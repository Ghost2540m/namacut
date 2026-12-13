import type { ClipAppearance, ProjectFrame, TimelineClip } from "./model";
import { clipDuration, clipTimeAtSource } from "./model";
import { pictureRect } from "./framing";
import { resolveMotionKeyframes } from "./motion";

export type ResolvedClipAppearance = Required<ClipAppearance>;

export const DEFAULT_CLIP_APPEARANCE: Readonly<ResolvedClipAppearance> = Object.freeze({
  brightness: 1,
  contrast: 1,
  saturation: 1,
  fadeIn: 0,
  fadeOut: 0,
  title: "",
  titlePosition: "bottom",
  textColor: "#ffffff",
  titleFont: "Vazirmatn",
});

function bounded(value: number | undefined, fallback: number, maximum: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(maximum, value)) : fallback;
}

/** Legacy clips need no migration. Invalid transient form values never reach canvas. */
export function resolveClipAppearance(clip: Pick<TimelineClip, "appearance">): ResolvedClipAppearance {
  const appearance = clip.appearance;
  return {
    brightness: bounded(appearance?.brightness, 1, 2),
    contrast: bounded(appearance?.contrast, 1, 2),
    saturation: bounded(appearance?.saturation, 1, 2),
    fadeIn: bounded(appearance?.fadeIn, 0, 10),
    fadeOut: bounded(appearance?.fadeOut, 0, 10),
    title: typeof appearance?.title === "string" ? appearance.title.slice(0, 120) : "",
    titlePosition: appearance?.titlePosition === "top" || appearance?.titlePosition === "center" ? appearance.titlePosition : "bottom",
    textColor: typeof appearance?.textColor === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(appearance.textColor) ? appearance.textColor : "#ffffff",
    titleFont: appearance?.titleFont && ["Vazirmatn", "Tahoma", "Arial", "Georgia"].includes(appearance.titleFont) ? appearance.titleFont : "Vazirmatn",
  };
}

/** Shared by CSS preview and canvas export. */
export function getClipFilter(clip: Pick<TimelineClip, "appearance">): string {
  const appearance = resolveClipAppearance(clip);
  if (appearance.brightness === 1 && appearance.contrast === 1 && appearance.saturation === 1) return "none";
  return `brightness(${appearance.brightness}) contrast(${appearance.contrast}) saturate(${appearance.saturation})`;
}

/** Fades are visual and clip-relative; they do not change the source audio volume. */
export function getClipOpacity(clip: Pick<TimelineClip, "appearance" | "inPoint" | "outPoint">, sourceTime: number, outputTime?: number): number {
  const duration = clipDuration(clip as TimelineClip);
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(sourceTime)) return 0;
  const appearance = resolveClipAppearance(clip);
  const elapsed = Math.max(0, Math.min(duration, outputTime ?? clipTimeAtSource(clip as TimelineClip, sourceTime)));
  const remaining = Math.max(0, duration - elapsed);
  const fadeIn = Math.min(appearance.fadeIn, duration);
  const fadeOut = Math.min(appearance.fadeOut, duration);
  return Math.max(0, Math.min(1, fadeIn > 0 ? elapsed / fadeIn : 1, fadeOut > 0 ? remaining / fadeOut : 1));
}

function titleLines(context: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.trim().split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/u)) {
      if (!word) continue;
      const candidate = line ? `${line} ${word}` : word;
      if (context.measureText(candidate).width <= maxWidth) { line = candidate; continue; }
      if (line) { lines.push(line); line = ""; }
      for (const character of Array.from(word)) {
        if (line && context.measureText(line + character).width > maxWidth) { lines.push(line); line = character; }
        else line += character;
      }
    }
    if (line) lines.push(line);
  }
  if (lines.length <= 4) return lines;
  const visible = lines.slice(0, 4);
  let last = visible[3];
  while (last && context.measureText(last + "…").width > maxWidth) last = Array.from(last).slice(0, -1).join("");
  visible[3] = last + "…";
  return visible;
}

function darkText(color: string) {
  const hex = color.length === 4 ? color.slice(1).split("").map((digit) => digit + digit).join("") : color.slice(1);
  const value = Number.parseInt(hex, 16);
  return ((value >> 16) * 0.299 + ((value >> 8) & 255) * 0.587 + (value & 255) * 0.114) < 128;
}

/** Draw only title content; callers clear their overlay canvas before drawing. */
export function drawClipOverlay(context: CanvasRenderingContext2D, clip: TimelineClip, width: number, height: number, sourceTime: number, outputTime?: number): void {
  const appearance = resolveClipAppearance(clip);
  const motion = resolveMotionKeyframes(clip.motion?.title, outputTime ?? clipTimeAtSource(clip, sourceTime), { x: .5, y: appearance.titlePosition === "top" ? .15 : appearance.titlePosition === "center" ? .5 : .85, scale: 1, opacity: 1 });
  const opacity = getClipOpacity(clip, sourceTime, outputTime) * motion.opacity;
  if (!appearance.title.trim() || opacity <= 0 || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  context.save();
  try {
    context.filter = "none";
    context.globalAlpha = opacity;
    const fontSize = Math.max(12, Math.min(96, Math.round(Math.min(width * 0.045, height * 0.06)))) * motion.scale;
    const lineHeight = fontSize * 1.45;
    context.font = `600 ${fontSize}px "${appearance.titleFont}", "Tahoma", sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.direction = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u.test(appearance.title) ? "rtl" : "ltr";
    const lines = titleLines(context, appearance.title, width * 0.84);
    const textHeight = lines.length * lineHeight;
    const margin = Math.max(fontSize, height * 0.075);
    const legacyTop = appearance.titlePosition === "top" ? margin : appearance.titlePosition === "center" ? (height - textHeight) / 2 : height - margin - textHeight;
    const hasPosition = clip.motion?.title?.some((key) => key.y !== undefined);
    const blockTop = hasPosition ? motion.y * height - textHeight / 2 : legacyTop;
    context.fillStyle = appearance.textColor;
    context.strokeStyle = darkText(appearance.textColor) ? "rgba(255,255,255,0.9)" : "rgba(0,0,0,0.9)";
    context.lineWidth = Math.max(2, fontSize * 0.065);
    context.lineJoin = "round";
    context.shadowColor = "rgba(0,0,0,0.7)";
    context.shadowBlur = fontSize * 0.25;
    context.shadowOffsetY = fontSize * 0.05;
    lines.forEach((line, index) => {
      const y = blockTop + (index + 0.5) * lineHeight;
      context.strokeText(line, width * motion.x, y, width * 0.84);
      context.fillText(line, width * motion.x, y, width * 0.84);
    });
  } finally { context.restore(); }
}

/** One compositor for both preview and export: black, letterbox, grade, fade, title. */
export function drawStyledFrame(context: CanvasRenderingContext2D, video: HTMLVideoElement, clip: TimelineClip, width: number, height: number, sourceTime: number, frame?: ProjectFrame, outputTime?: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  context.save();
  try {
    context.filter = "none";
    context.globalAlpha = 1;
    context.fillStyle = "#000000";
    context.fillRect(0, 0, width, height);
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      const motion = resolveMotionKeyframes(clip.motion?.picture, outputTime ?? clipTimeAtSource(clip, sourceTime), { x: clip.framing?.x ?? .5, y: clip.framing?.y ?? .5, scale: clip.framing?.scale ?? 1, opacity: 1 });
      const rect = pictureRect(video.videoWidth, video.videoHeight, width, height, frame, { ...motion, scale: Math.max(1, motion.scale) });
      context.filter = getClipFilter(clip);
      context.globalAlpha = getClipOpacity(clip, sourceTime, outputTime) * motion.opacity;
      context.drawImage(video, rect.x, rect.y, rect.width, rect.height);
    }
  } finally { context.restore(); }
  drawClipOverlay(context, clip, width, height, sourceTime, outputTime);
}
