/** Lowest and highest sensitivity accepted for gamepads and touch controls. */
export const SENSITIVITY_RANGE = { min: 0.25, max: 4 } as const;

/** Highest dead zone accepted for gamepad sticks. */
export const MAX_DEADZONE = 0.9;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Ignores small values (stick drift) and rescales the rest so the output still goes from 0 to 1.
 * Works on signed values: `-1…1`.
 */
export function applyDeadzone(value: number, deadzone: number): number {
  const size = Math.abs(value);
  if (size <= deadzone) return 0;
  return Math.sign(value) * Math.min(1, (size - deadzone) / (1 - deadzone));
}

/**
 * Response curve of analog controls: `sign(v) · |v|^(1 / sensitivity)`.
 *
 * - `1`: linear (half the stick = half the value).
 * - Above 1: reacts more to small movements (half the stick at sensitivity 2 gives about 0.7).
 * - Below 1: finer control near the center (half the stick at sensitivity 0.5 gives 0.25).
 *
 * A full movement always gives the full value, whatever the sensitivity.
 */
export function applySensitivity(value: number, sensitivity: number): number {
  const size = Math.min(1, Math.abs(value));
  if (size === 0) return 0;
  return Math.sign(value) * size ** (1 / sensitivity);
}

/** Dead zone, then response curve. */
export function shapeAnalog(value: number, deadzone: number, sensitivity: number): number {
  return applySensitivity(applyDeadzone(value, deadzone), sensitivity);
}

/** Wraps an angle in radians to `-π…π`. */
export function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/**
 * Steering angle of a phone held like a steering wheel, in radians (positive = turned right,
 * clockwise), from the gravity reading of the accelerometer.
 *
 * @param gravity `accelerationIncludingGravity` (`x`, `y` in the device's portrait frame).
 * @param screenAngle `screen.orientation.angle` in degrees (0, 90, 180, 270).
 * @param neutral Gravity direction on screen when the wheel is straight; `null` = held level.
 *
 * The result only depends on the angle between `neutral` and the current direction, so it is the
 * same whichever sign convention the browser uses for gravity.
 */
export function tiltAngle(
  gravity: { x: number; y: number },
  screenAngle: number,
  neutral: { x: number; y: number } | null,
): number {
  const radians = (screenAngle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  // Gravity in screen coordinates (x right, y up).
  const x = gravity.x * cos - gravity.y * sin;
  const y = gravity.x * sin + gravity.y * cos;
  const reference = neutral ?? { x: 0, y: y < 0 ? -1 : 1 };
  const cross = reference.x * y - reference.y * x;
  const dot = reference.x * x + reference.y * y;
  return Math.atan2(cross, dot);
}

/** Gravity direction on screen, for {@link tiltAngle}'s `neutral` (calibration). */
export function screenGravity(gravity: { x: number; y: number }, screenAngle: number): { x: number; y: number } {
  const radians = (screenAngle * Math.PI) / 180;
  const x = gravity.x * Math.cos(radians) - gravity.y * Math.sin(radians);
  const y = gravity.x * Math.sin(radians) + gravity.y * Math.cos(radians);
  const length = Math.hypot(x, y) || 1;
  return { x: x / length, y: y / length };
}
