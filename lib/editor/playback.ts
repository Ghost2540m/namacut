import { clipDuration, clipTimeAtSource, isValidClipPlayback, isValidProject, MIN_CLIP_DURATION, sliceClipRange, sliceMotionKeyframes, sourceAtClipTime, timelineDuration, timelineEntries, type ClipPlayback, type EditorProject, type MotionKeyframe, type TimelineClip } from "./model";

function remapKeys(keys: MotionKeyframe[] | undefined, map: (time: number) => number): MotionKeyframe[] | undefined {
  if (!keys) return keys;
  const result: MotionKeyframe[] = [];
  for (const key of keys) {
    const time = Math.max(0, Math.min(86400, map(key.time)));
    const next = { ...key, time };
    if (result.length && Math.abs(result[result.length - 1].time - time) < 1e-7) result[result.length - 1] = next;
    else result.push(next);
  }
  return result;
}

/** Ripple annotations follow the edit; music that already spans it keeps its own speed. */
export function remapProjectAnnotations(project: EditorProject, map: (time: number) => number): EditorProject {
  return {
    ...project,
    overlays: project.overlays?.map((clip) => ({ ...clip, start: Math.max(0, Math.min(86400, map(clip.start))) })),
    captions: project.captions?.map((cue) => ({ ...cue, start: map(cue.start), end: map(cue.end), words: cue.words?.map((word) => ({ ...word, start: map(word.start), end: map(word.end) })) })),
    beatMarkers: project.beatMarkers && [...new Set(project.beatMarkers.map((time) => Math.round(map(time) * 1000000) / 1000000).filter((time) => time >= 0 && time <= 86400))],
    branding: project.branding && { ...project.branding, keyframes: remapKeys(project.branding.keyframes, map) },
  };
}

/** Preserve source anchors when changing rate, including nonlinear speed ramps. */
export function changeClipPlayback(project: EditorProject, clipId: string, playback?: ClipPlayback): EditorProject {
  const index = project.clips.findIndex((clip) => clip.id === clipId), original = project.clips[index];
  if (!original || playback !== undefined && !isValidClipPlayback(playback)) throw new Error("invalid-playback");
  const changed: TimelineClip = { ...original, playback };
  const oldDuration = clipDuration(original), newDuration = clipDuration(changed);
  if (newDuration < MIN_CLIP_DURATION - 1e-7) throw new Error("clip-too-short");
  const mapLocal = (time: number) => original.playback?.freeze || changed.playback?.freeze ? Math.max(0, Math.min(newDuration, time / oldDuration * newDuration)) : clipTimeAtSource(changed, sourceAtClipTime(original, time));
  if (changed.motion) changed.motion = { picture: remapKeys(changed.motion.picture, mapLocal), title: remapKeys(changed.motion.title, mapLocal) };
  const clips = project.clips.map((clip) => clip.id === clipId ? changed : clip);
  const before = timelineEntries(project.clips), after = timelineEntries(clips);
  const oldTotal = timelineDuration(project.clips), newTotal = timelineDuration(clips);
  const map = (time: number): number => {
    if (time >= oldTotal) return time + newTotal - oldTotal;
    const entry = before.find((item) => time < item.end) || before[before.length - 1];
    if (!entry) return time;
    const target = after[entry.index], oldStart = before[entry.index - 1]?.end || 0, newStart = after[entry.index - 1]?.end || 0;
    const convert = (elapsed: number) => entry.clip.playback?.freeze || target.clip.playback?.freeze ? elapsed / clipDuration(entry.clip) * clipDuration(target.clip) : clipTimeAtSource(target.clip, sourceAtClipTime(entry.clip, elapsed));
    const low = convert(oldStart - entry.start), high = convert(clipDuration(entry.clip));
    const fraction = high - low > 1e-8 ? (convert(Math.max(oldStart, time) - entry.start) - low) / (high - low) : 0;
    return newStart + Math.max(0, Math.min(1, fraction)) * (target.end - newStart);
  };
  const result = { ...remapProjectAnnotations(project, map), clips, updatedAt: Date.now() };
  if (!isValidProject(result)) throw new Error("invalid-playback-project");
  return result;
}

/** Adjacent blends become midpoint cuts before a new clip can change their half-clip limits. */
function flattenFreezeBoundaries(project: EditorProject, selectedIndex: number): EditorProject {
  const entries = timelineEntries(project.clips);
  const clear = entries.map((entry, index) => entry.overlap > 0 && (index === selectedIndex || index + 1 === selectedIndex));
  if (!clear.some(Boolean)) return project;
  const bounds = (index: number) => ({ start: clear[index - 1] ? entries[index - 1].end - entries[index - 1].overlap / 2 : entries[index].start, end: clear[index] ? entries[index].end - entries[index].overlap / 2 : entries[index].end });
  let changed = true;
  while (changed) {
    changed = false;
    entries.forEach((entry, index) => {
      if (!entry.overlap || clear[index]) return;
      const own = bounds(index), next = bounds(index + 1);
      if (Math.min(own.end - own.start, next.end - next.start) / 2 < entry.overlap - 1e-7) { clear[index] = true; changed = true; }
    });
  }
  const clips = entries.map((entry, index) => {
    const range = bounds(index);
    const next = sliceClipRange(entry.clip, range.start - entry.start, range.end - entry.start);
    return { ...next, transition: clear[index] || !entry.overlap ? undefined : { ...entry.clip.transition!, duration: entry.overlap } };
  });
  if (Math.abs(timelineDuration(clips) - timelineDuration(project.clips)) > 1e-5) throw new Error("invalid-freeze-boundaries");
  return { ...project, clips };
}

/** Insert a silent still-frame section without creating a new media Blob. */
export function insertFreezeFrame(project: EditorProject, clipId: string, elapsed: number, holdSeconds: number, idFactory: () => string = () => crypto.randomUUID()): { project: EditorProject; clipId: string; time: number } {
  const index = project.clips.findIndex((clip) => clip.id === clipId);
  let clip = project.clips[index];
  if (!clip || clip.playback?.freeze || !Number.isFinite(elapsed) || !Number.isFinite(holdSeconds) || holdSeconds < .1 || holdSeconds > 30) throw new Error("invalid-freeze");
  const requestedTime = timelineEntries(project.clips)[index].start + Math.max(0, Math.min(clipDuration(clip), elapsed));
  project = flattenFreezeBoundaries(project, index);
  clip = project.clips[index];
  elapsed = requestedTime - timelineEntries(project.clips)[index].start;
  const duration = clipDuration(clip);
  let at = Math.max(0, Math.min(duration, elapsed));
  if (at < MIN_CLIP_DURATION) at = 0;
  if (duration - at < MIN_CLIP_DURATION) at = duration;
  const entries = timelineEntries(project.clips), insertion = entries[index].start + at;
  const frozen: TimelineClip = { ...clip, id: idFactory(), name: `${clip.name} · Freeze`, transition: undefined, volume: 0, playback: { freeze: { at: Math.max(clip.inPoint, Math.min(clip.outPoint - .00001, sourceAtClipTime(clip, at))), duration: holdSeconds } }, motion: clip.motion && { picture: sliceMotionKeyframes(clip.motion.picture, at, at), title: sliceMotionKeyframes(clip.motion.title, at, at) } };
  const pieces: TimelineClip[] = [];
  if (at >= MIN_CLIP_DURATION) pieces.push({ ...sliceClipRange(clip, 0, at), transition: undefined });
  pieces.push(frozen);
  if (duration - at >= MIN_CLIP_DURATION) pieces.push(sliceClipRange(clip, at, duration, at > 0 ? idFactory() : clip.id));
  else frozen.transition = clip.transition;
  const clips = [...project.clips.slice(0, index), ...pieces, ...project.clips.slice(index + 1)];
  const delta = timelineDuration(clips) - timelineDuration(project.clips);
  const result: EditorProject = { ...remapProjectAnnotations(project, (time) => time < insertion ? time : time + delta), clips, updatedAt: Date.now() };
  if (!isValidProject(result)) throw new Error("invalid-freeze-project");
  const frozenEntry = timelineEntries(clips).find((entry) => entry.clip.id === frozen.id)!;
  return { project: result, clipId: frozen.id, time: frozenEntry.start };
}

export function playbackSelectionTime(project: EditorProject, clipId: string, time: number): number {
  const entry = timelineEntries(project.clips).find((item) => item.clip.id === clipId);
  return entry ? Math.max(0, Math.min(clipDuration(entry.clip), time - entry.start)) : 0;
}
