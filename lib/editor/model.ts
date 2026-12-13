export type MediaAsset = {
  id: string;
  name: string;
  blob: Blob;
  duration: number;
  width: number;
  height: number;
  type: string;
  thumbnail?: string;
  kind?: "video" | "audio";
};

export type EditorFont = "Tahoma" | "Arial" | "Georgia" | "Vazirmatn";
export type SubtitleWord = { text: string; start: number; end: number; color?: string };
export type SubtitleCue = { id: string; start: number; end: number; text: string; words?: SubtitleWord[] };
export type SubtitleStyle = { fontFamily?: EditorFont; fontSize?: number; color?: string; background?: boolean; position?: "top" | "center" | "bottom"; safeArea?: "standard" | "short-video" | "story"; persianTextPolish?: boolean; karaoke?: boolean; highlightColor?: string };
export type MotionKeyframe = { time: number; x?: number; y?: number; scale?: number; opacity?: number; easing?: "linear" | "ease-in-out" };
export type ClipMotion = { picture?: MotionKeyframe[]; title?: MotionKeyframe[] };
export type ClipPlayback = { rate?: number; ramp?: { from: number; to: number }; freeze?: { at: number; duration: number } };
export type Branding = { logoDataUrl?: string; logoX?: number; logoY?: number; logoWidth?: number; keyframes?: MotionKeyframe[] };
export type ProjectFrame = { aspect?: "source" | "16:9" | "9:16" | "1:1"; fit?: "contain" | "cover" };
export type ClipFraming = { x?: number; y?: number; scale?: number };
export type ClipAudio = { fadeIn?: number; fadeOut?: number; role?: "music" | "voice"; ducking?: boolean };

export type ClipAppearance = {
  brightness?: number;
  contrast?: number;
  saturation?: number;
  fadeIn?: number;
  fadeOut?: number;
  title?: string;
  titlePosition?: "top" | "center" | "bottom";
  textColor?: string;
  titleFont?: EditorFont;
};

export type ClipTransition = { type: "dissolve" | "dip-black" | "slide-left"; duration: number };

export type TimelineClip = {
  id: string;
  assetId: string;
  name: string;
  inPoint: number;
  outPoint: number;
  volume: number;
  appearance?: ClipAppearance;
  framing?: ClipFraming;
  audio?: ClipAudio;
  transition?: ClipTransition;
  playback?: ClipPlayback;
  motion?: ClipMotion;
};

export type OverlayClip = TimelineClip & {
  start: number;
  x?: number;
  y?: number;
  width?: number;
};

export type EditorProject = {
  version: 1;
  id: string;
  name: string;
  updatedAt: number;
  assets: MediaAsset[];
  clips: TimelineClip[];
  overlays?: OverlayClip[];
  captions?: SubtitleCue[];
  subtitleStyle?: SubtitleStyle;
  branding?: Branding;
  frame?: ProjectFrame;
  templateAppearance?: ClipAppearance;
  beatMarkers?: number[];
};

export const MIN_CLIP_DURATION = 0.1;
export const MAX_PROJECT_BYTES = 500 * 1024 * 1024;

const EDITOR_FONTS = ["Tahoma", "Arial", "Georgia", "Vazirmatn"];
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const within = (value: unknown, min: number, max: number) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const color = (value: unknown) => typeof value === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);

export function isValidClipAudio(value: unknown): value is ClipAudio {
  if (!object(value)) return false;
  return ["fadeIn", "fadeOut"].every((key) => value[key] === undefined || within(value[key], 0, 10)) &&
    (value.role === undefined || value.role === "music" || value.role === "voice") &&
    (value.ducking === undefined || typeof value.ducking === "boolean");
}

export function isValidClipFraming(value: unknown): value is ClipFraming {
  if (!object(value)) return false;
  return ["x", "y"].every((key) => value[key] === undefined || within(value[key], 0, 1)) && (value.scale === undefined || within(value.scale, 1, 3));
}

export function isValidProjectFrame(value: unknown): value is ProjectFrame {
  return object(value) && (value.aspect === undefined || typeof value.aspect === "string" && ["source", "16:9", "9:16", "1:1"].includes(value.aspect)) &&
    (value.fit === undefined || value.fit === "contain" || value.fit === "cover");
}

export function isValidSubtitleStyle(value: unknown): value is SubtitleStyle {
  return object(value) && (value.fontFamily === undefined || typeof value.fontFamily === "string" && EDITOR_FONTS.includes(value.fontFamily)) &&
    (value.fontSize === undefined || within(value.fontSize, .02, .1)) && (value.color === undefined || color(value.color)) &&
    (value.background === undefined || typeof value.background === "boolean") &&
    (value.persianTextPolish === undefined || typeof value.persianTextPolish === "boolean") &&
    (value.karaoke === undefined || typeof value.karaoke === "boolean") &&
    (value.highlightColor === undefined || color(value.highlightColor)) &&
    (value.position === undefined || typeof value.position === "string" && ["top", "center", "bottom"].includes(value.position)) &&
    (value.safeArea === undefined || value.safeArea === "standard" || value.safeArea === "short-video" || value.safeArea === "story");
}

export function isValidBranding(value: unknown): value is Branding {
  return object(value) && (value.logoDataUrl === undefined || (typeof value.logoDataUrl === "string" && value.logoDataUrl.length <= 1_400_000 && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value.logoDataUrl))) &&
    ["logoX", "logoY"].every((key) => value[key] === undefined || within(value[key], 0, 1)) && (value.logoWidth === undefined || within(value.logoWidth, .05, .5)) &&
    (value.keyframes === undefined || isValidMotionKeyframes(value.keyframes));
}

export function isValidSubtitles(value: unknown): value is SubtitleCue[] {
  if (!Array.isArray(value) || value.length > 2000) return false;
  const ids = new Set<string>();
  return value.every((cue) => {
    if (!object(cue) || typeof cue.id !== "string" || !cue.id || cue.id.length > 128 || ids.has(cue.id) || !within(cue.start, 0, 86400) || !within(cue.end, 0, 86400) || Number(cue.end) <= Number(cue.start) || typeof cue.text !== "string" || cue.text.length > 1000) return false;
    if (!cue.text.trim()) return false;
    if (cue.words !== undefined) {
      if (!Array.isArray(cue.words) || cue.words.length > 200) return false;
      let end = Number(cue.start);
      for (const word of cue.words) {
        if (!object(word) || typeof word.text !== "string" || !word.text.trim() || word.text.length > 1000 || !within(word.start, end - 1e-6, Number(cue.end)) || !within(word.end, Number(word.start) + .000001, Number(cue.end) + 1e-6) || (word.color !== undefined && !color(word.color))) return false;
        end = Number(word.end);
      }
      if (cue.words.map((word) => word.text.trim()).join(" ").replace(/\s+/gu, " ") !== cue.text.trim().replace(/\s+/gu, " ")) return false;
    }
    ids.add(cue.id); return true;
  });
}

export function createProject(name = "Untitled project"): EditorProject {
  return { version: 1, id: crypto.randomUUID(), name, updatedAt: Date.now(), assets: [], clips: [] };
}

export function isValidClipAppearance(value: unknown): value is ClipAppearance {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const appearance = value as ClipAppearance;
  for (const field of ["brightness", "contrast", "saturation"] as const) {
    const number = appearance[field];
    if (number !== undefined && (!Number.isFinite(number) || number < 0 || number > 2)) return false;
  }
  for (const field of ["fadeIn", "fadeOut"] as const) {
    const number = appearance[field];
    if (number !== undefined && (!Number.isFinite(number) || number < 0 || number > 10)) return false;
  }
  if (appearance.title !== undefined && (typeof appearance.title !== "string" || appearance.title.length > 120)) return false;
  if (appearance.titlePosition !== undefined && !["top", "center", "bottom"].includes(appearance.titlePosition)) return false;
  if (appearance.textColor !== undefined && (typeof appearance.textColor !== "string" || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(appearance.textColor))) return false;
  if (appearance.titleFont !== undefined && !EDITOR_FONTS.includes(appearance.titleFont)) return false;
  return true;
}

export function isValidMotionKeyframes(value: unknown): value is MotionKeyframe[] {
  if (!Array.isArray(value) || value.length > 120) return false;
  let previous = -1;
  for (const key of value) {
    if (!object(key) || !within(key.time, 0, 86400) || Number(key.time) <= previous || !["x", "y", "opacity"].every((field) => key[field] === undefined || within(key[field], 0, 1)) || (key.scale !== undefined && !within(key.scale, .25, 3)) || (key.easing !== undefined && key.easing !== "linear" && key.easing !== "ease-in-out")) return false;
    previous = Number(key.time);
  }
  return true;
}

export function isValidClipPlayback(value: unknown): value is ClipPlayback {
  if (!object(value)) return false;
  if ([value.rate, value.ramp, value.freeze].filter((item) => item !== undefined).length > 1) return false;
  return (value.rate === undefined || within(value.rate, .25, 4)) &&
    (value.ramp === undefined || object(value.ramp) && within(value.ramp.from, .25, 4) && within(value.ramp.to, .25, 4)) &&
    (value.freeze === undefined || object(value.freeze) && within(value.freeze.at, 0, 86400) && within(value.freeze.duration, .1, 30));
}

function rates(clip: TimelineClip): [number, number] {
  const playback = clip.playback;
  if (playback?.ramp && isValidClipPlayback(playback)) return [playback.ramp.from, playback.ramp.to];
  const rate = playback?.rate && within(playback.rate, .25, 4) ? playback.rate : 1;
  return [rate, rate];
}

/** Ramps vary linearly across source distance; integration keeps every clock reversible. */
export function clipDuration(clip: TimelineClip): number {
  if (clip.playback?.freeze && isValidClipPlayback(clip.playback)) return clip.playback.freeze.duration;
  const span = Math.max(0, clip.outPoint - clip.inPoint), [from, to] = rates(clip);
  return Math.abs(to - from) < 1e-8 ? span / from : span * Math.log(to / from) / (to - from);
}

export function sourceAtClipTime(clip: TimelineClip, elapsed: number): number {
  if (clip.playback?.freeze) return clip.playback.freeze.at;
  const time = Math.max(0, Math.min(clipDuration(clip), Number.isFinite(elapsed) ? elapsed : 0));
  const span = Math.max(0, clip.outPoint - clip.inPoint), [from, to] = rates(clip), slope = span > 0 ? (to - from) / span : 0;
  return clip.inPoint + Math.max(0, Math.min(span, Math.abs(slope) < 1e-8 ? time * from : from * Math.expm1(slope * time) / slope));
}

export function clipTimeAtSource(clip: TimelineClip, sourceTime: number): number {
  if (clip.playback?.freeze) return 0;
  const span = Math.max(0, clip.outPoint - clip.inPoint), distance = Math.max(0, Math.min(span, sourceTime - clip.inPoint));
  const [from, to] = rates(clip), slope = span > 0 ? (to - from) / span : 0;
  return Math.abs(slope) < 1e-8 ? distance / from : Math.log1p(slope * distance / from) / slope;
}

export function playbackRateAtClipTime(clip: TimelineClip, elapsed: number): number {
  const [from, to] = rates(clip), span = Math.max(0, clip.outPoint - clip.inPoint);
  return Math.max(.25, Math.min(4, span > 0 ? from + (to - from) * (sourceAtClipTime(clip, elapsed) - clip.inPoint) / span : from));
}

export function sliceMotionKeyframes(keys: MotionKeyframe[] | undefined, from: number, to: number): MotionKeyframe[] | undefined {
  if (!keys?.length) return keys;
  const sample = (time: number): MotionKeyframe => {
    const left = [...keys].reverse().find((key) => key.time <= time) || keys[0];
    const value: MotionKeyframe = { time: time - from, easing: left.easing };
    for (const field of ["x", "y", "scale", "opacity"] as const) {
      const track = keys.filter((key) => key[field] !== undefined);
      if (!track.length) continue;
      const a = [...track].reverse().find((key) => key.time <= time) || track[0], b = track.find((key) => key.time > time) || a;
      let progress = b.time > a.time ? Math.max(0, Math.min(1, (time - a.time) / (b.time - a.time))) : 0;
      if (a.easing === "ease-in-out") progress = progress * progress * (3 - 2 * progress);
      value[field] = a[field]! + (b[field]! - a[field]!) * progress;
    }
    return value;
  };
  const kept = keys.filter((key) => key.time >= from && key.time <= to).map((key) => ({ ...key, time: key.time - from }));
  if (!kept.length || keys.some((key) => key.time < from) && kept[0].time > 1e-8) kept.unshift(sample(from));
  if (keys.some((key) => key.time > to) && kept[kept.length - 1].time < to - from - 1e-8) kept.push(sample(to));
  return kept;
}

/** Return an independent retained output-time section, or throw for an unusable range. */
export function sliceClipRange(clip: TimelineClip, from: number, to: number, id = clip.id): TimelineClip {
  const duration = clipDuration(clip);
  if (![from, to].every(Number.isFinite) || from < -1e-7 || to > duration + 1e-7 || to - from < MIN_CLIP_DURATION - 1e-7) throw new Error("invalid-clip-range");
  from = Math.max(0, from); to = Math.min(duration, to);
  const next: TimelineClip = { ...clip, id, inPoint: sourceAtClipTime(clip, from), outPoint: sourceAtClipTime(clip, to) };
  if (clip.playback?.freeze) { next.inPoint = clip.inPoint; next.outPoint = clip.outPoint; next.playback = { freeze: { ...clip.playback.freeze, duration: to - from } }; }
  else if (clip.playback?.ramp) next.playback = { ramp: { from: playbackRateAtClipTime(clip, from), to: playbackRateAtClipTime(clip, to) } };
  if (clip.motion) next.motion = { picture: sliceMotionKeyframes(clip.motion.picture, from, to), title: sliceMotionKeyframes(clip.motion.title, from, to) };
  if (to < duration - 1e-7) next.transition = undefined;
  return next;
}

export function isValidClipTransition(value: unknown): value is ClipTransition {
  return object(value) && ["dissolve", "dip-black", "slide-left"].includes(String(value.type)) && within(value.duration, .05, 5);
}

export function effectiveTransitionDuration(clip: TimelineClip, next?: TimelineClip): number {
  if (!next || !clip.transition || !isValidClipTransition(clip.transition)) return 0;
  return Math.max(0, Math.min(clip.transition.duration, clipDuration(clip) / 2, clipDuration(next) / 2));
}

export type TimelineEntry = { clip: TimelineClip; index: number; start: number; end: number; overlap: number };
export function timelineEntries(clips: readonly TimelineClip[]): TimelineEntry[] {
  let start = 0;
  return clips.map((clip, index) => {
    const end = start + clipDuration(clip), overlap = effectiveTransitionDuration(clip, clips[index + 1]);
    const entry = { clip, index, start, end, overlap };
    start = end - overlap; return entry;
  });
}
export function timelineDuration(clips: readonly TimelineClip[]) {
  const entries = timelineEntries(clips); return entries[entries.length - 1]?.end || 0;
}
export function clipStartTime(clips: readonly TimelineClip[], index: number) { return timelineEntries(clips)[index]?.start || 0; }

/** Outgoing stays primary during the blend; incoming starts with its overlap consumed. */
export function clipAtTime(clips: TimelineClip[], time: number) {
  for (const entry of timelineEntries(clips)) {
    if (time < entry.end || entry.index === clips.length - 1) return { ...entry, sourceTime: sourceAtClipTime(entry.clip, time - entry.start) };
  }
  return null;
}
export function transitionAtTime(clips: readonly TimelineClip[], time: number) {
  const entries = timelineEntries(clips);
  for (const outgoing of entries) {
    if (!outgoing.overlap || time < outgoing.end - outgoing.overlap || time >= outgoing.end) continue;
    const incoming = entries[outgoing.index + 1];
    return { outgoing, incoming, start: incoming.start, end: outgoing.end, duration: outgoing.overlap, progress: Math.max(0, Math.min(1, (time - incoming.start) / outgoing.overlap)), type: outgoing.clip.transition!.type };
  }
  return null;
}

export function splitClip(clips: TimelineClip[], id: string, sourceTime: number, newId: string): TimelineClip[] {
  const index = clips.findIndex((clip) => clip.id === id);
  const clip = clips[index];
  if (!clip || clip.playback?.freeze || !Number.isFinite(sourceTime)) return clips;
  const time = clipTimeAtSource(clip, sourceTime), duration = clipDuration(clip);
  if (time < MIN_CLIP_DURATION - 1e-9 || duration - time < MIN_CLIP_DURATION - 1e-9) return clips;
  return [...clips.slice(0, index), sliceClipRange(clip, 0, time), sliceClipRange(clip, time, duration, newId), ...clips.slice(index + 1)];
}

export function moveClip(clips: TimelineClip[], id: string, direction: -1 | 1): TimelineClip[] {
  const index = clips.findIndex((clip) => clip.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= clips.length) return clips;
  const updated = [...clips];
  [updated[index], updated[target]] = [updated[target], updated[index]];
  return updated;
}

export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds)) return "00:00.0";
  const tenths = Math.floor(Math.max(0, seconds) * 10 + 0.00001);
  return `${String(Math.floor(tenths / 600)).padStart(2, "0")}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}

export function isValidProject(value: unknown): value is EditorProject {
  if (!value || typeof value !== "object") return false;
  const project = value as EditorProject;
  if (project.version !== 1 || typeof project.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(project.id) || typeof project.name !== "string" || project.name.length > 80 || !Number.isFinite(project.updatedAt) || project.updatedAt < 0 || !Array.isArray(project.assets) || !Array.isArray(project.clips) || project.assets.length > 1000 || project.clips.length > 10000) return false;
  const ids = new Set<string>();
  let bytes = 0;
  for (const asset of project.assets) {
    if (!asset || typeof asset.id !== "string" || !asset.id || asset.id.length > 128 || ids.has(asset.id) || typeof asset.name !== "string" || asset.name.length > 1024 || typeof asset.type !== "string" || asset.type.length > 200 || !(asset.blob instanceof Blob) || asset.blob.size <= 0 || !Number.isFinite(asset.duration) || asset.duration < MIN_CLIP_DURATION || !Number.isFinite(asset.width) || !Number.isFinite(asset.height) || (asset.kind !== undefined && asset.kind !== "video" && asset.kind !== "audio")) return false;
    if (asset.kind === "audio" ? (asset.width !== 0 || asset.height !== 0) : (asset.width <= 0 || asset.height <= 0)) return false;
    if (asset.thumbnail !== undefined && (typeof asset.thumbnail !== "string" || asset.thumbnail.length > 1_400_000 || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]*={0,2}$/.test(asset.thumbnail))) return false;
    ids.add(asset.id);
    bytes += asset.blob.size;
  }
  if (bytes > MAX_PROJECT_BYTES) return false;
  const assetsById = new Map(project.assets.map((asset) => [asset.id, asset]));
  const clipIds = new Set<string>();
  function validClip(clip: TimelineClip) {
    const asset = assetsById.get(clip?.assetId);
    if (!clip || typeof clip.id !== "string" || !clip.id || clip.id.length > 128 || typeof clip.name !== "string" || clip.name.length > 1024 || clipIds.has(clip.id) || !asset || !Number.isFinite(clip.inPoint) || !Number.isFinite(clip.outPoint) || clip.inPoint < 0 || clip.outPoint <= clip.inPoint || clip.outPoint > asset.duration + 0.01 || clipDuration(clip) < MIN_CLIP_DURATION - 0.00001 || !Number.isFinite(clip.volume) || clip.volume < 0 || clip.volume > 1 || (clip.appearance !== undefined && !isValidClipAppearance(clip.appearance))) return false;
    if ((clip.audio !== undefined && !isValidClipAudio(clip.audio)) || (clip.framing !== undefined && !isValidClipFraming(clip.framing))) return false;
    if (clip.transition !== undefined && !isValidClipTransition(clip.transition)) return false;
    if (clip.playback !== undefined && !isValidClipPlayback(clip.playback)) return false;
    if (clip.playback?.freeze && (clip.playback.freeze.at < clip.inPoint || clip.playback.freeze.at >= clip.outPoint)) return false;
    if (clip.motion !== undefined && (!object(clip.motion) || (clip.motion.picture !== undefined && !isValidMotionKeyframes(clip.motion.picture)) || (clip.motion.title !== undefined && !isValidMotionKeyframes(clip.motion.title)))) return false;
    clipIds.add(clip.id);
    return true;
  }
  if (!project.clips.every((clip) => validClip(clip) && assetsById.get(clip.assetId)?.kind !== "audio")) return false;
  if ((project.captions !== undefined && !isValidSubtitles(project.captions)) ||
    (project.subtitleStyle !== undefined && !isValidSubtitleStyle(project.subtitleStyle)) ||
    (project.branding !== undefined && !isValidBranding(project.branding)) ||
    (project.frame !== undefined && !isValidProjectFrame(project.frame)) ||
    (project.templateAppearance !== undefined && !isValidClipAppearance(project.templateAppearance))) return false;
  if (project.beatMarkers !== undefined && (!Array.isArray(project.beatMarkers) || project.beatMarkers.length > 10000 || !project.beatMarkers.every((time, index) => within(time, 0, 86400) && (index === 0 || time > project.beatMarkers![index - 1])))) return false;
  if (project.overlays === undefined) return true;
  if (!Array.isArray(project.overlays) || project.overlays.length > 1000) return false;
  return project.overlays.every((overlay) => {
    if (!validClip(overlay) || !Number.isFinite(overlay.start) || overlay.start < 0 || overlay.start > 86400) return false;
    for (const field of ["x", "y"] as const) {
      const value = overlay[field];
      if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) return false;
    }
    return overlay.width === undefined || (Number.isFinite(overlay.width) && overlay.width >= 0.05 && overlay.width <= 1);
  });
}
