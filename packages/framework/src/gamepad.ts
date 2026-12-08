import { applyDeadzone, applySensitivity } from './controls-math';

/**
 * Buttons of a gamepad with the browser's "standard" layout (Xbox names; on a PlayStation pad
 * `A` = ✕, `B` = ○, `X` = □, `Y` = △, `LB`/`RB` = L1/R1, `LT`/`RT` = L2/R2). The index in this list
 * is the index in `Gamepad.buttons`.
 */
export const GAMEPAD_BUTTONS = [
  'A',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'Back',
  'Start',
  'LS',
  'RS',
  'DpadUp',
  'DpadDown',
  'DpadLeft',
  'DpadRight',
  'Home',
] as const;

/** One direction of a stick: `[axis index, direction]`. */
export const GAMEPAD_STICK_DIRECTIONS = {
  LeftStickLeft: [0, -1],
  LeftStickRight: [0, 1],
  LeftStickUp: [1, -1],
  LeftStickDown: [1, 1],
  RightStickLeft: [2, -1],
  RightStickRight: [2, 1],
  RightStickUp: [3, -1],
  RightStickDown: [3, 1],
} as const satisfies Record<string, readonly [number, -1 | 1]>;

export type GamepadButton = (typeof GAMEPAD_BUTTONS)[number];
export type GamepadStickDirection = keyof typeof GAMEPAD_STICK_DIRECTIONS;
/** Anything that can be bound to an action on a gamepad: a button or one direction of a stick. */
export type GamepadInput = GamepadButton | GamepadStickDirection;

/** Every gamepad input name, buttons first. */
export const GAMEPAD_INPUTS: readonly GamepadInput[] = [
  ...GAMEPAD_BUTTONS,
  ...(Object.keys(GAMEPAD_STICK_DIRECTIONS) as GamepadStickDirection[]),
];

/** Analog buttons (triggers): their pressure goes through the dead zone and sensitivity too. */
const ANALOG_BUTTONS: ReadonlySet<GamepadInput> = new Set(['LT', 'RT']);

/** Dead zone of the triggers (small: they rest at 0). */
const TRIGGER_DEADZONE = 0.05;

/** The parts of the browser's `Gamepad` the framework reads (easy to fake in tests). */
export interface GamepadState {
  readonly connected: boolean;
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  readonly axes: readonly number[];
}

export function isGamepadInput(value: unknown): value is GamepadInput {
  return typeof value === 'string' && (GAMEPAD_INPUTS as readonly string[]).includes(value);
}

function isStickDirection(input: GamepadInput): input is GamepadStickDirection {
  return Object.hasOwn(GAMEPAD_STICK_DIRECTIONS, input);
}

/**
 * Value of one input of a gamepad, `0…1`, after the dead zone (sticks) and the response curve
 * (sticks and triggers). Digital buttons give 0 or 1.
 */
export function readGamepadInput(pad: GamepadState, input: GamepadInput, deadzone: number, sensitivity: number): number {
  if (isStickDirection(input)) {
    const [axis, direction] = GAMEPAD_STICK_DIRECTIONS[input];
    const raw = (pad.axes[axis] ?? 0) * direction;
    return raw <= 0 ? 0 : applySensitivity(applyDeadzone(raw, deadzone), sensitivity);
  }
  const button = pad.buttons[GAMEPAD_BUTTONS.indexOf(input)];
  if (button === undefined) return 0;
  if (ANALOG_BUTTONS.has(input)) return applySensitivity(applyDeadzone(button.value, TRIGGER_DEADZONE), sensitivity);
  return button.pressed || button.value > 0.5 ? 1 : 0;
}

/**
 * The input the player is clearly pressing (a button, or a stick pushed past half way), or
 * `null`. Used to remap gamepad controls ("press the button you want").
 */
export function strongestGamepadInput(pad: GamepadState): GamepadInput | null {
  for (const input of GAMEPAD_INPUTS) {
    if (readGamepadInput(pad, input, 0.5, 1) > 0.2) return input;
  }
  return null;
}

/** `true` if the player is using the gamepad right now (a button pressed or a stick moved). */
export function isGamepadActive(pad: GamepadState): boolean {
  return pad.buttons.some((button) => button.pressed || button.value > 0.3) || pad.axes.some((axis) => Math.abs(axis) > 0.3);
}
