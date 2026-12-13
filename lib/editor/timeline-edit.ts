import { clipDuration, clipTimeAtSource, sliceClipRange, timelineEntries, type TimelineClip } from "./model";

export type TrimEdge = "in" | "out";

function extendStartMotion(original: TimelineClip, next: TimelineClip, addedSeconds: number): TimelineClip {
  if (!original.motion || addedSeconds <= 0) return next;
  return { ...next, motion: { picture: original.motion.picture?.map((key) => ({ ...key, time: key.time + addedSeconds })), title: original.motion.title?.map((key) => ({ ...key, time: key.time + addedSeconds })) } };
}

function duration(clip: TimelineClip) {
  return clipDuration(clip);
}

/** Cumulative cut positions, in the LTR timeline clock rather than source time. */
export function timelineBoundaries(clips: readonly TimelineClip[]): number[] {
  const entries = timelineEntries(clips);
  return [...entries.map((entry) => entry.start), entries[entries.length - 1]?.end || 0];
}

/** Snap to the closest usable point; ties choose the earlier point consistently. */
export function snapTimelineTime(time: number, points: readonly number[], threshold: number): { time: number; snapped: boolean } {
  if (!Number.isFinite(time) || !Number.isFinite(threshold) || threshold < 0) return { time, snapped: false };
  let nearest = time;
  let distance = threshold + 1e-9;
  let found = false;
  for (const point of points) {
    if (!Number.isFinite(point) || point < 0) continue;
    const difference = Math.abs(point - time);
    if (difference < distance - 1e-9 || (Math.abs(difference - distance) <= 1e-9 && (!found || point < nearest))) {
      nearest = point;
      distance = difference;
      found = true;
    }
  }
  return found ? { time: nearest, snapped: true } : { time, snapped: false };
}

/** Retains all source/appearance data and returns the original array for no-ops. */
export function reorderTimelineClip(clips: TimelineClip[], id: string, targetIndex: number): TimelineClip[] {
  const from = clips.findIndex((clip) => clip.id === id);
  if (from < 0 || !Number.isInteger(targetIndex)) return clips;
  const to = Math.max(0, Math.min(clips.length - 1, targetIndex));
  if (from === to) return clips;
  const next = [...clips];
  const [clip] = next.splice(from, 1);
  next.splice(to, 0, clip);
  return next;
}

/** Move a selected set by one slot while preserving its order and leaving unselected clips stable. */
export function reorderTimelineClips(clips: TimelineClip[], ids: readonly string[], direction: -1 | 1): TimelineClip[] {
  if (direction !== -1 && direction !== 1 || !ids.length) return clips;
  const selected = new Set(ids);
  if (selected.size === 0 || !clips.some((clip) => selected.has(clip.id))) return clips;
  const next = [...clips];
  let moved = false;
  if (direction < 0) {
    for (let index = 1; index < next.length; index++) {
      if (selected.has(next[index].id) && !selected.has(next[index - 1].id)) {
        [next[index - 1], next[index]] = [next[index], next[index - 1]];
        moved = true;
      }
    }
  } else {
    for (let index = next.length - 2; index >= 0; index--) {
      if (selected.has(next[index].id) && !selected.has(next[index + 1].id)) {
        [next[index], next[index + 1]] = [next[index + 1], next[index]];
        moved = true;
      }
    }
  }
  return moved ? next : clips;
}

/** A clip changes slot only when its dragged center crosses another clip center. */
export function reorderIndexAtTime(clips: readonly TimelineClip[], id: string, draggedCenterTime: number): number {
  const original = clips.findIndex((clip) => clip.id === id);
  if (original < 0 || !Number.isFinite(draggedCenterTime)) return original;
  let index = 0;
  for (const { clip, start } of timelineEntries(clips)) {
    if (clip.id !== id && draggedCenterTime >= start + duration(clip) / 2) index++;
  }
  return index;
}

/** Ripple trim: the sequence remains gap-free and following clips move with it. */
export function trimTimelineClip(clip: TimelineClip, edge: TrimEdge, deltaSeconds: number, sourceDuration: number, minimumDuration = 0.1): TimelineClip {
  if (!Number.isFinite(deltaSeconds) || !Number.isFinite(sourceDuration) || !Number.isFinite(minimumDuration) || minimumDuration <= 0 || sourceDuration < minimumDuration || !Number.isFinite(clip.inPoint) || !Number.isFinite(clip.outPoint)) return clip;
  const outputDuration = clipDuration(clip);
  if (clip.playback?.freeze) {
    const nextDuration = Math.max(minimumDuration, Math.min(30, outputDuration + (edge === "in" ? -deltaSeconds : deltaSeconds)));
    if (Math.abs(nextDuration - outputDuration) < 1e-9) return clip;
    if (nextDuration < outputDuration) return sliceClipRange(clip, edge === "in" ? outputDuration - nextDuration : 0, edge === "in" ? outputDuration : nextDuration);
    return extendStartMotion(clip, { ...clip, playback: { freeze: { ...clip.playback.freeze, duration: nextDuration } } }, edge === "in" ? nextDuration - outputDuration : 0);
  }
  if (clip.playback?.ramp) {
    const { from, to } = clip.playback.ramp, span = clip.outPoint - clip.inPoint, slope = (to - from) / span;
    if (Math.abs(slope) < 1e-8) return trimTimelineClip({ ...clip, playback: { rate: from } }, edge, deltaSeconds, sourceDuration, minimumDuration);
    const distanceAt = (elapsed: number) => from * Math.expm1(slope * elapsed) / slope;
    const elapsedAt = (source: number) => Math.log1p(slope * (source - clip.inPoint) / from) / slope;
    const boundAtRate = (rate: number) => clip.inPoint + (rate - from) / slope;
    const lowerSource = Math.max(0, slope > 0 ? boundAtRate(.25) : boundAtRate(4));
    const upperSource = Math.min(sourceDuration, slope > 0 ? boundAtRate(4) : boundAtRate(.25));
    const targetElapsed = edge === "in" ? Math.max(elapsedAt(lowerSource), Math.min(outputDuration - minimumDuration, deltaSeconds)) : Math.max(minimumDuration, Math.min(elapsedAt(upperSource), outputDuration + deltaSeconds));
    if (Math.abs(targetElapsed - (edge === "in" ? 0 : outputDuration)) < 1e-9) return clip;
    if (edge === "in" && targetElapsed >= 0) return sliceClipRange(clip, targetElapsed, outputDuration);
    if (edge === "out" && targetElapsed <= outputDuration) return sliceClipRange(clip, 0, targetElapsed);
    const source = Math.max(lowerSource, Math.min(upperSource, clip.inPoint + distanceAt(targetElapsed)));
    return extendStartMotion(clip, { ...clip, ...(edge === "in" ? { inPoint: source } : { outPoint: source }), playback: { ramp: { from: edge === "in" ? Math.max(.25, Math.min(4, from + slope * (source - clip.inPoint))) : from, to: edge === "out" ? Math.max(.25, Math.min(4, from + slope * (source - clip.inPoint))) : to } } }, edge === "in" ? -targetElapsed : 0);
  }
  const rate = clip.playback?.rate || 1;
  const field = edge === "in" ? "inPoint" : "outPoint";
  const lower = edge === "in" ? 0 : clip.inPoint + minimumDuration * rate;
  const upper = edge === "in" ? clip.outPoint - minimumDuration * rate : sourceDuration;
  if (lower > upper) return clip;
  const target = Math.max(lower, Math.min(upper, Math.round((clip[field] + deltaSeconds * rate) * 1000) / 1000));
  if (Math.abs(target - clip[field]) < 1e-9) return clip;
  if (target >= clip.inPoint && target <= clip.outPoint && (clip.playback || clip.motion)) return sliceClipRange(clip, edge === "in" ? clipTimeAtSource(clip, target) : 0, edge === "out" ? clipTimeAtSource(clip, target) : outputDuration);
  return extendStartMotion(clip, { ...clip, [field]: target }, edge === "in" ? (clip.inPoint - target) / rate : 0);
}
