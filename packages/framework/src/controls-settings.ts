import { MAX_DEADZONE, SENSITIVITY_RANGE, clamp } from './controls-math';
import { isGamepadInput, type GamepadInput } from './gamepad';

/**
 * The device the player is using right now:
 * - `keyboard`: a computer (keyboard and mouse),
 * - `gamepad`: a game controller,
 * - `touch`: a phone or tablet (on-screen controls).
 */
export type ControlDevice = 'keyboard' | 'gamepad' | 'touch';

/**
 * How the player steers on a touch screen:
 * - `buttons`: a left and a right button,
 * - `joystick`: a virtual stick moved sideways,
 * - `wheel`: an on-screen steering wheel turned with a finger,
 * - `tilt`: turning the phone like a steering wheel (accelerometer).
 */
export type TouchSteering = 'buttons' | 'joystick' | 'wheel' | 'tilt';
export const TOUCH_STEERING_MODES: readonly TouchSteering[] = ['buttons', 'joystick', 'wheel', 'tilt'];

/** Where an on-screen control is: its center as a fraction of the game area, and its size in CSS pixels. */
export interface TouchPlacement {
  /** Center, from the left edge: 0 = left, 1 = right. */
  x: number;
  /** Center, from the top edge: 0 = top, 1 = bottom. */
  y: number;
  /** Size in CSS pixels (diameter of round controls, height of pedals). */
  size: number;
}

export const TOUCH_SIZE_RANGE = { min: 32, max: 400 } as const;

/**
 * Everything the player can change, as plain JSON (save it wherever you want, or use
 * `controls.persist()`). Bindings and layout only hold what differs from the defaults, so new
 * actions and controls added by a game update get their default values.
 */
export interface ControlSettings {
  version: 1;
  /** Keys (`KeyboardEvent.code`) per action, for the actions the player remapped. */
  keyboard: Record<string, string[]>;
  gamepad: {
    /** Gamepad inputs per action, for the actions the player remapped. */
    bindings: Record<string, GamepadInput[]>;
    /** Response curve of sticks and triggers, see `applySensitivity`. 1 = linear. */
    sensitivity: number;
    /** Stick movement ignored around the center, `0…0.9`. */
    deadzone: number;
  };
  touch: {
    steering: TouchSteering;
    /** Response curve of the joystick, steering wheel and tilt. 1 = linear. */
    sensitivity: number;
    /** Placement per on-screen control id, for the controls the player moved or resized. */
    layout: Record<string, TouchPlacement>;
  };
}

export function defaultControlSettings(): ControlSettings {
  return {
    version: 1,
    keyboard: {},
    gamepad: { bindings: {}, sensitivity: 1, deadzone: 0.15 },
    touch: { steering: 'buttons', sensitivity: 1, layout: {} },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function clampSensitivity(value: number): number {
  return clamp(value, SENSITIVITY_RANGE.min, SENSITIVITY_RANGE.max);
}

export function clampDeadzone(value: number): number {
  return clamp(value, 0, MAX_DEADZONE);
}

export function clampPlacement(placement: TouchPlacement): TouchPlacement {
  return {
    x: clamp(placement.x, 0, 1),
    y: clamp(placement.y, 0, 1),
    size: clamp(placement.size, TOUCH_SIZE_RANGE.min, TOUCH_SIZE_RANGE.max),
  };
}

export function isTouchSteering(value: unknown): value is TouchSteering {
  return typeof value === 'string' && (TOUCH_STEERING_MODES as readonly string[]).includes(value);
}

/**
 * Turns anything (e.g. JSON read back from storage, possibly old or edited by hand) into valid
 * settings: invalid parts fall back to their defaults, numbers are clamped to their range.
 */
export function sanitizeControlSettings(raw: unknown): ControlSettings {
  const result = defaultControlSettings();
  if (!isRecord(raw)) return result;

  if (isRecord(raw['keyboard'])) {
    for (const [action, keys] of Object.entries(raw['keyboard'])) {
      if (Array.isArray(keys)) result.keyboard[action] = keys.filter((key): key is string => typeof key === 'string' && key !== '');
    }
  }

  const gamepad = raw['gamepad'];
  if (isRecord(gamepad)) {
    if (isRecord(gamepad['bindings'])) {
      for (const [action, inputs] of Object.entries(gamepad['bindings'])) {
        if (Array.isArray(inputs)) result.gamepad.bindings[action] = inputs.filter(isGamepadInput);
      }
    }
    if (finite(gamepad['sensitivity'])) result.gamepad.sensitivity = clampSensitivity(gamepad['sensitivity']);
    if (finite(gamepad['deadzone'])) result.gamepad.deadzone = clampDeadzone(gamepad['deadzone']);
  }

  const touch = raw['touch'];
  if (isRecord(touch)) {
    if (isTouchSteering(touch['steering'])) result.touch.steering = touch['steering'];
    if (finite(touch['sensitivity'])) result.touch.sensitivity = clampSensitivity(touch['sensitivity']);
    if (isRecord(touch['layout'])) {
      for (const [id, placement] of Object.entries(touch['layout'])) {
        if (isRecord(placement) && finite(placement['x']) && finite(placement['y']) && finite(placement['size'])) {
          result.touch.layout[id] = clampPlacement({ x: placement['x'], y: placement['y'], size: placement['size'] });
        }
      }
    }
  }
  return result;
}
