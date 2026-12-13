import { clipDuration, effectiveTransitionDuration, isValidProject, MIN_CLIP_DURATION, sliceClipRange, timelineDuration, timelineEntries, type EditorProject, type MotionKeyframe, type TimelineClip } from "./model";

export type TimeRange = { start: number; end: number };
const EPSILON = 1e-6;

export class RippleEditError extends Error {
  constructor(readonly code: "invalid-ranges" | "tiny-remainder" | "too-many-pieces" | "invalid-project") { super(code); this.name = "RippleEditError"; }
}

/** Validate first; merging intervals prevents double deletion of overlapping cues. */
export function normalizeRemovalRanges(ranges: readonly TimeRange[], duration: number): TimeRange[] {
  if (!Number.isFinite(duration) || duration < 0 || !Array.isArray(ranges) || ranges.length > 2000 || ranges.some((range) => !range || !Number.isFinite(range.start) || !Number.isFinite(range.end) || range.start < 0 || range.end <= range.start || range.end > duration + EPSILON)) throw new RippleEditError("invalid-ranges");
  const result: TimeRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const previous = result[result.length - 1];
    if (previous && range.start <= previous.end + EPSILON) previous.end = Math.min(duration, Math.max(previous.end, range.end));
    else result.push({ start: range.start, end: Math.min(duration, range.end) });
  }
  return result;
}

export function rippleTime(time: number, removals: readonly TimeRange[]): number {
  let removed = 0;
  for (const range of removals) {
    if (time <= range.start) break;
    removed += Math.max(0, Math.min(time, range.end) - range.start);
  }
  return Math.max(0, time - removed);
}

function retain(start: number, end: number, removals: readonly TimeRange[]): TimeRange[] {
  const result: TimeRange[] = [];
  let cursor = start;
  for (const range of removals) {
    if (range.end <= cursor || range.start >= end) continue;
    if (range.start > cursor + EPSILON) result.push({ start: cursor, end: Math.min(range.start, end) });
    cursor = Math.max(cursor, range.end);
    if (cursor >= end) break;
  }
  if (cursor < end - EPSILON) result.push({ start: cursor, end });
  return result;
}

function retimeBrandKeys(keys: MotionKeyframe[], removals: readonly TimeRange[]): MotionKeyframe[] {
  const sample = (time: number): MotionKeyframe => {
    const left = [...keys].reverse().find((key) => key.time <= time) || keys[0], right = keys.find((key) => key.time > time) || left;
    let ratio = right.time > left.time ? Math.max(0, Math.min(1, (time - left.time) / (right.time - left.time))) : 0;
    if (left.easing === "ease-in-out") ratio = ratio * ratio * (3 - 2 * ratio);
    const value: MotionKeyframe = { time: rippleTime(time, removals), easing: left.easing };
    for (const field of ["x", "y", "scale", "opacity"] as const) {
      const from = left[field] ?? right[field], to = right[field] ?? from;
      if (from !== undefined && to !== undefined) value[field] = from + (to - from) * ratio;
    }
    return value;
  };
  const result = new Map<number, MotionKeyframe>();
  for (const key of keys) if (!removals.some((range) => key.time >= range.start && key.time < range.end)) result.set(rippleTime(key.time, removals), { ...key, time: rippleTime(key.time, removals) });
  // At a collapsed gap, preserve the value at the retained right boundary.
  if (keys.length) for (const range of removals) result.set(rippleTime(range.end, removals), sample(range.end));
  if (result.size > 120) throw new RippleEditError("too-many-pieces");
  return [...result.values()].sort((a, b) => a.time - b.time);
}

/** One project replacement = one undo step. Source Blobs are never changed. */
export function rippleDelete(project: EditorProject, ranges: readonly TimeRange[], newId = () => crypto.randomUUID()): EditorProject {
  if (!isValidProject(project)) throw new RippleEditError("invalid-project");
  const duration = timelineDuration(project.clips), removals = normalizeRemovalRanges(ranges, duration);
  if (!removals.length) return project;
  const entries = timelineEntries(project.clips);
  const touched = entries.map((entry) => removals.some((range) => range.start < entry.end - EPSILON && range.end > entry.start + EPSILON));
  // Flatten only adjoining blends. Their midpoint remains the hard-cut time,
  // so clearing a transition does not accidentally lengthen the new timeline.
  const clear = entries.map((entry, index) => entry.overlap > 0 && (touched[index] || touched[index + 1]));
  function bounds(index: number) {
    const entry = entries[index], previous = entries[index - 1];
    return { start: clear[index - 1] ? previous.end - previous.overlap / 2 : entry.start, end: clear[index] ? entry.end - entry.overlap / 2 : entry.end };
  }
  // Midpoint trims can shorten a neighboring clip below a remaining blend's
  // half-clip constraint. Propagate that boundary conversion until stable.
  let changed = true;
  while (changed) {
    changed = false;
    entries.forEach((entry, index) => {
      if (!entry.overlap || clear[index]) return;
      const own = bounds(index), next = bounds(index + 1);
      if (Math.min((own.end - own.start) / 2, (next.end - next.start) / 2) < entry.overlap - EPSILON) { clear[index] = true; changed = true; }
    });
  }
  const clips: TimelineClip[] = [];
  entries.forEach((entry, index) => {
    const boundary = bounds(index), pieces = retain(boundary.start, boundary.end, removals);
    pieces.forEach((piece, pieceIndex) => {
      if (piece.end - piece.start < MIN_CLIP_DURATION - EPSILON) throw new RippleEditError("tiny-remainder");
      const sliced = sliceClipRange(entry.clip, piece.start - entry.start, piece.end - entry.start, pieceIndex === 0 ? entry.clip.id : newId());
      if (!sliced) throw new RippleEditError("tiny-remainder");
      const clip: TimelineClip = { ...sliced, transition: undefined };
      if (!clear[index] && pieceIndex === pieces.length - 1 && entry.overlap > 0) clip.transition = { ...entry.clip.transition!, duration: effectiveTransitionDuration(entry.clip, entries[index + 1]?.clip) };
      clips.push(clip);
    });
  });
  const overlays = project.overlays?.flatMap((overlay) => retain(overlay.start, overlay.start + clipDuration(overlay), removals).map((piece, index) => {
    if (piece.end - piece.start < MIN_CLIP_DURATION - EPSILON) throw new RippleEditError("tiny-remainder");
    const sliced = sliceClipRange(overlay, piece.start - overlay.start, piece.end - overlay.start, index === 0 ? overlay.id : newId());
    if (!sliced) throw new RippleEditError("tiny-remainder");
    return { ...overlay, ...sliced, start: rippleTime(piece.start, removals), transition: undefined };
  }));
  const captions = project.captions?.flatMap((cue) => retain(cue.start, cue.end, removals).flatMap((piece, index) => {
    const words = cue.words?.filter((word) => word.start < piece.end && word.end > piece.start).map((word) => ({ ...word, start: rippleTime(Math.max(piece.start, word.start), removals), end: rippleTime(Math.min(piece.end, word.end), removals) }));
    if (words && !words.length) return [];
    return [{ ...cue, id: index === 0 ? cue.id : newId(), start: rippleTime(piece.start, removals), end: rippleTime(piece.end, removals), ...(words ? { words, text: words.map((word) => word.text.trim()).join(" ") } : {}) }];
  }));
  const nextDuration = duration - removals.reduce((sum, range) => sum + range.end - range.start, 0);
  const beatMarkers = project.beatMarkers?.filter((time) => !removals.some((range) => time >= range.start && time < range.end)).map((time) => rippleTime(time, removals)).filter((time) => time <= nextDuration + EPSILON);
  const branding = project.branding?.keyframes?.length ? { ...project.branding, keyframes: retimeBrandKeys(project.branding.keyframes, removals) } : project.branding;
  const result = { ...project, clips, ...(overlays ? { overlays } : {}), ...(captions ? { captions } : {}), ...(beatMarkers ? { beatMarkers } : {}), ...(branding ? { branding } : {}) };
  if (clips.length > 10000 || (overlays?.length || 0) > 1000 || (captions?.length || 0) > 2000) throw new RippleEditError("too-many-pieces");
  if (Math.abs(timelineDuration(clips) - nextDuration) > 1e-4 || !isValidProject(result)) throw new RippleEditError("invalid-project");
  return result;
}
