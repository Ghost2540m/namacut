import type { ClipMotion, MotionKeyframe } from "./model";

export type MotionState = { x: number; y: number; scale: number; opacity: number };
export const DEFAULT_MOTION: MotionState = { x: .5, y: .5, scale: 1, opacity: 1 };
export const MAX_MOTION_KEYS = 120;
const properties = ["x", "y", "scale", "opacity"] as const;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Sparse tracks interpolate each property independently; endpoint values hold. */
export function resolveMotionKeyframes(keys: readonly MotionKeyframe[] | undefined, time: number, defaults: MotionState = DEFAULT_MOTION): MotionState {
  const output = { ...defaults };
  if (!keys?.length || !Number.isFinite(time)) return output;
  const sorted = keys.filter((key) => Number.isFinite(key.time)).slice().sort((a, b) => a.time - b.time);
  for (const property of properties) {
    const track = sorted.filter((key) => typeof key[property] === "number" && Number.isFinite(key[property]));
    if (!track.length) continue;
    let left = track[0], right = track[track.length - 1];
    if (time <= left.time) right = left;
    else if (time >= right.time) left = right;
    else for (let index = 0; index < track.length - 1; index++) if (time >= track[index].time && time < track[index + 1].time) { left = track[index]; right = track[index + 1]; break; }
    let progress = left === right ? 0 : clamp((time - left.time) / (right.time - left.time), 0, 1);
    if (left.easing === "ease-in-out") progress = progress * progress * (3 - 2 * progress);
    const value = left[property]! + (right[property]! - left[property]!) * progress;
    output[property] = clamp(value, property === "scale" ? .25 : 0, property === "scale" ? 3 : 1);
  }
  return output;
}

/** Keep boundary states when splitting/trimming, with output-relative times. */
export function sliceMotionKeyframes(keys: readonly MotionKeyframe[] | undefined, from: number, to: number): MotionKeyframe[] | undefined {
  if (!keys?.length) return undefined;
  if (![from, to].every(Number.isFinite) || from < 0 || to <= from) return [];
  const present = properties.filter((property) => keys.some((key) => key[property] !== undefined));
  const boundary = (time: number): MotionKeyframe => {
    const state = resolveMotionKeyframes(keys, time);
    const preceding = [...keys].sort((a, b) => a.time - b.time).filter((key) => key.time <= time).at(-1);
    return { time: time - from, ...Object.fromEntries(present.map((property) => [property, state[property]])), ...(preceding?.easing ? { easing: preceding.easing } : {}) };
  };
  const interior = keys.filter((key) => key.time > from && key.time < to).map((key) => ({ ...key, time: key.time - from }));
  const retained = interior.length <= MAX_MOTION_KEYS - 2 ? interior : Array.from({ length: MAX_MOTION_KEYS - 2 }, (_, index) => interior[Math.round(index * (interior.length - 1) / (MAX_MOTION_KEYS - 3))]);
  return [boundary(from), ...retained, boundary(to)];
}

/** A factor of .5 makes every key happen twice as fast. */
export function retimeMotionKeyframes(keys: readonly MotionKeyframe[] | undefined, factor: number): MotionKeyframe[] | undefined {
  if (!keys) return undefined;
  if (!Number.isFinite(factor) || factor <= 0) return [];
  return keys.map((key) => ({ ...key, time: key.time * factor }));
}

export function sliceClipMotion(motion: ClipMotion | undefined, from: number, to: number): ClipMotion | undefined {
  if (!motion) return undefined;
  return { ...(motion.picture ? { picture: sliceMotionKeyframes(motion.picture, from, to) } : {}), ...(motion.title ? { title: sliceMotionKeyframes(motion.title, from, to) } : {}) };
}

/** Retain existing scale/opacity keys while replacing position with tracked data. */
export function mergeTrackedMotion(existing: readonly MotionKeyframe[] | undefined, tracked: readonly MotionKeyframe[], defaults: MotionState): MotionKeyframe[] {
  const fixed = [...new Set((existing || []).map((key) => key.time))].sort((a, b) => a - b);
  const candidates = tracked.map((key) => key.time).filter((time) => !fixed.some((value) => Math.abs(value - time) < .001));
  const remaining = Math.max(0, MAX_MOTION_KEYS - fixed.length);
  const added = candidates.length <= remaining ? candidates : Array.from({ length: remaining }, (_, index) => candidates[Math.round(index * (candidates.length - 1) / Math.max(1, remaining - 1))]);
  return [...new Set([...fixed, ...added])].sort((a, b) => a - b).slice(0, MAX_MOTION_KEYS).map((time) => {
    const original = existing?.find((key) => Math.abs(key.time - time) < .001);
    const position = resolveMotionKeyframes(tracked, time);
    return { ...resolveMotionKeyframes(existing, time, defaults), time, x: position.x, y: position.y, easing: original?.easing || "linear" };
  });
}
