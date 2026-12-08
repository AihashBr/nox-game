import type { Keyframe, Vec3 } from './common';

/** A transform offset: `position` is added, `rotation` (degrees) is added, `scale` is multiplied. */
export interface TransformOffset {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

export function noOffset(): TransformOffset {
  return { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
}

type Channel = 'position' | 'rotation' | 'scale';

/** Keyframes closer than this (seconds) are the same keyframe. */
export const KEYFRAME_TOLERANCE = 1 / 120;

function sampleChannel(keyframes: readonly Keyframe[], channel: Channel, time: number, fallback: Vec3): Vec3 {
  const keys = keyframes
    .filter((key): key is Keyframe & Record<Channel, Vec3> => key[channel] !== undefined)
    .sort((a, b) => a.time - b.time);
  const first = keys[0];
  const last = keys.at(-1);
  if (first === undefined || last === undefined) return [...fallback];
  if (time <= first.time) return [...first[channel]];
  if (time >= last.time) return [...last[channel]];
  for (let index = 1; index < keys.length; index += 1) {
    const next = keys[index];
    const previous = keys[index - 1];
    if (next === undefined || previous === undefined || time > next.time) continue;
    const span = next.time - previous.time;
    const t = span <= 0 ? 1 : (time - previous.time) / span;
    const a = previous[channel];
    const b = next[channel];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  return [...last[channel]];
}

/**
 * The offset at `time` (seconds into the animation). Each channel (position, rotation, scale) is
 * interpolated linearly between the keyframes that set it; before the first one and after the
 * last one it holds their value; a channel no keyframe sets is no offset.
 */
export function sampleKeyframes(keyframes: readonly Keyframe[], time: number): TransformOffset {
  const none = noOffset();
  return {
    position: sampleChannel(keyframes, 'position', time, none.position),
    rotation: sampleChannel(keyframes, 'rotation', time, none.rotation),
    scale: sampleChannel(keyframes, 'scale', time, none.scale),
  };
}

/**
 * Adds a keyframe, or merges it into the one already at that time (within
 * `KEYFRAME_TOLERANCE`). Returns the keyframes sorted by time.
 */
export function setKeyframe(keyframes: readonly Keyframe[], key: Keyframe): Keyframe[] {
  const result = keyframes.map((item) => ({ ...item }));
  const existing = result.find((item) => Math.abs(item.time - key.time) <= KEYFRAME_TOLERANCE);
  if (existing === undefined) result.push({ ...key });
  else {
    if (key.position !== undefined) existing.position = key.position;
    if (key.rotation !== undefined) existing.rotation = key.rotation;
    if (key.scale !== undefined) existing.scale = key.scale;
  }
  return result.sort((a, b) => a.time - b.time);
}

/** Removes the keyframe at `time` (within `KEYFRAME_TOLERANCE`). */
export function removeKeyframe(keyframes: readonly Keyframe[], time: number): Keyframe[] {
  return keyframes.filter((item) => Math.abs(item.time - time) > KEYFRAME_TOLERANCE);
}
