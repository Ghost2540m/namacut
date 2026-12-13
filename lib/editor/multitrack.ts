import { clipDuration, MIN_CLIP_DURATION, sliceClipRange, timelineDuration, timelineEntries, type EditorProject, type OverlayClip, type SubtitleCue } from "./model";
import { retimeSubtitleCue } from "./subtitles";
import { trimTimelineClip } from "./timeline-edit";

export type MultitrackTarget = { kind: "overlay" | "caption"; id: string };
export type MultitrackMode = "move" | "in" | "out";
export type MultitrackItem = MultitrackTarget & { start: number; end: number; name: string; index: number };
export type MultitrackRow = { id: string; kind: "audio" | "video" | "caption"; items: MultitrackItem[] };
const clamp = (value: number, lower: number, upper: number) => Math.max(lower, Math.min(upper, value));
const rounded = (value: number) => Math.round(value * 1000) / 1000;

/** Video/audio sources keep their own rows; non-overlapping captions share compact lanes. */
export function multitrackRows(project: EditorProject): MultitrackRow[] {
  const rows: MultitrackRow[] = (project.overlays || []).map((clip, index) => ({ id: `overlay:${clip.id}`, kind: project.assets.find((asset) => asset.id === clip.assetId)?.kind === "audio" ? "audio" : "video", items: [{ kind: "overlay", id: clip.id, start: clip.start, end: clip.start + clipDuration(clip), name: clip.name, index }] }));
  const lanes: MultitrackRow[] = [];
  const captions = (project.captions || []).map((cue, index) => ({ kind: "caption" as const, id: cue.id, start: cue.start, end: cue.end, name: cue.text, index })).sort((a, b) => a.start - b.start || a.end - b.end);
  for (const item of captions) {
    let lane = lanes.find((row) => row.items[row.items.length - 1].end <= item.start);
    if (!lane) { lane = { id: `captions:${lanes.length}`, kind: "caption", items: [] }; lanes.push(lane); }
    lane.items.push(item);
  }
  return [...rows, ...lanes];
}

export function multitrackBounds(project: EditorProject, target: MultitrackTarget): { start: number; end: number } | undefined {
  if (target.kind === "caption") { const cue = project.captions?.find((item) => item.id === target.id); return cue ? { start: cue.start, end: cue.end } : undefined; }
  const clip = project.overlays?.find((item) => item.id === target.id);
  return clip ? { start: clip.start, end: clip.start + clipDuration(clip) } : undefined;
}

function editOverlay(clip: OverlayClip, sourceDuration: number, mode: MultitrackMode, delta: number, total: number): OverlayClip {
  const duration = clipDuration(clip), length = Math.min(duration, total);
  if (length < MIN_CLIP_DURATION) return clip;
  const base = length < duration - 1e-7 ? { ...sliceClipRange(clip, 0, length), start: clip.start } : clip;
  if (mode === "move") {
    const start = clamp(rounded(clip.start + delta), 0, total - length);
    return start === clip.start && base === clip ? clip : { ...base, start };
  }
  const start = clamp(clip.start, 0, total - MIN_CLIP_DURATION);
  const boundedLength = Math.min(clipDuration(base), total - start);
  const bounded = boundedLength < clipDuration(base) - 1e-7 ? { ...sliceClipRange(base, 0, boundedLength), start } : { ...base, start };
  const requested = mode === "in" ? clamp(delta, -start, boundedLength - MIN_CLIP_DURATION) : clamp(delta, MIN_CLIP_DURATION - boundedLength, total - start - boundedLength);
  const next = trimTimelineClip(bounded, mode, requested, sourceDuration);
  const nextStart = mode === "in" ? start + boundedLength - clipDuration(next) : start;
  if (next === bounded && base === clip && start === clip.start) return clip;
  return { ...next, start: Math.max(0, nextStart) };
}

function editCaption(cue: SubtitleCue, mode: MultitrackMode, delta: number, total: number) {
  const minimum = Math.min(.01, total), length = Math.min(cue.end - cue.start, total);
  if (mode === "move") {
    const retained = length < cue.end - cue.start ? retimeSubtitleCue(cue, cue.start, cue.start + length) : cue;
    const start = clamp(rounded(cue.start + delta), 0, total - length);
    return retimeSubtitleCue(retained, start, start + length, true);
  }
  const start = clamp(cue.start, 0, Math.max(0, total - minimum)), end = clamp(cue.end, start + minimum, total);
  return mode === "in" ? retimeSubtitleCue(cue, clamp(rounded(cue.start + delta), 0, end - minimum), end) : retimeSubtitleCue(cue, start, clamp(rounded(cue.end + delta), start + minimum, total));
}

/** One pure change per gesture; drafts never mutate media, metadata or undo history. */
export function editMultitrackItem(project: EditorProject, target: MultitrackTarget, mode: MultitrackMode, delta: number): EditorProject {
  const total = timelineDuration(project.clips);
  if (!Number.isFinite(delta) || total < MIN_CLIP_DURATION || !["move", "in", "out"].includes(mode)) return project;
  if (Math.abs(delta) < 1e-9) return project;
  if (target.kind === "caption") {
    const cue = project.captions?.find((item) => item.id === target.id);
    if (!cue) return project;
    const next = editCaption(cue, mode, delta, total);
    if (next === cue || next.start === cue.start && next.end === cue.end && next.text === cue.text) return project;
    return { ...project, captions: project.captions!.map((item) => item.id === target.id ? next : item) };
  }
  const clip = project.overlays?.find((item) => item.id === target.id), asset = project.assets.find((item) => item.id === clip?.assetId);
  if (!clip || !asset) return project;
  const next = editOverlay(clip, asset.duration, mode, delta, total);
  if (next === clip || next.start === clip.start && next.inPoint === clip.inPoint && next.outPoint === clip.outPoint && clipDuration(next) === clipDuration(clip)) return project;
  return { ...project, overlays: project.overlays!.map((item) => item.id === target.id ? next : item) };
}

export function multitrackSnapPoints(project: EditorProject, target: MultitrackTarget, playhead: number): number[] {
  const total = timelineDuration(project.clips);
  return [0, total, playhead, ...(project.beatMarkers || []), ...timelineEntries(project.clips).flatMap((entry) => [entry.start, entry.end]), ...multitrackRows(project).flatMap((row) => row.items.filter((item) => item.kind !== target.kind || item.id !== target.id).flatMap((item) => [item.start, item.end]))].filter((point) => Number.isFinite(point) && point >= 0 && point <= total);
}
