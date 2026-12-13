import { clipDuration, sourceAtClipTime, type MediaAsset, type MotionKeyframe, type ProjectFrame, type TimelineClip } from "./model";
import { frameDimensions } from "./framing";
import { resolveMotionKeyframes } from "./motion";

export const MAX_TRACKING_SECONDS = 120;
export type TrackingPoint = { x: number; y: number };
export type GrayFrame = { width: number; height: number; data: Uint8Array };
export type TrackingTemplate = GrayFrame & { anchorX: number; anchorY: number };
export type TrackingResult = { keyframes: MotionKeyframe[]; confidence: number; samples: number };
export class TrackingError extends Error {
  constructor(public code: "source-too-large" | "low-texture" | "subject-lost" | "decode-failed" | "invalid-selection") { super(code); this.name = "TrackingError"; }
}
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function toGrayFrame(image: Pick<ImageData, "width" | "height" | "data">): GrayFrame {
  const data = new Uint8Array(image.width * image.height);
  for (let index = 0; index < data.length; index++) data[index] = Math.round(image.data[index * 4] * .299 + image.data[index * 4 + 1] * .587 + image.data[index * 4 + 2] * .114);
  return { width: image.width, height: image.height, data };
}

/** Fixed local image patch, including edges/texture around the chosen point. */
export function createTrackingTemplate(frame: GrayFrame, point: TrackingPoint, regionSize = .2): TrackingTemplate {
  if (![point.x, point.y, regionSize].every(Number.isFinite) || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1 || regionSize < .05 || regionSize > .5 || frame.width < 8 || frame.height < 8) throw new TrackingError("invalid-selection");
  const size = Math.max(8, Math.min(40, Math.round(Math.min(frame.width, frame.height) * regionSize)));
  const left = Math.round(clamp(point.x * (frame.width - 1) - size / 2, 0, frame.width - size));
  const top = Math.round(clamp(point.y * (frame.height - 1) - size / 2, 0, frame.height - size));
  const data = new Uint8Array(size * size);
  let sum = 0, squares = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const value = frame.data[(top + y) * frame.width + left + x]; data[y * size + x] = value; sum += value; squares += value * value; }
  if (squares / data.length - (sum / data.length) ** 2 < 25) throw new TrackingError("low-texture");
  return { width: size, height: size, data, anchorX: point.x * (frame.width - 1) - left, anchorY: point.y * (frame.height - 1) - top };
}

/** Bounded coarse-to-fine mean-square template matching, not face recognition. */
export function matchTrackingTemplate(frame: GrayFrame, template: TrackingTemplate, previous: TrackingPoint): TrackingPoint & { confidence: number } {
  const predictedX = previous.x * (frame.width - 1) - template.anchorX, predictedY = previous.y * (frame.height - 1) - template.anchorY;
  const radius = Math.max(12, Math.round(Math.max(frame.width, frame.height) * .2));
  const minX = Math.max(0, Math.floor(predictedX - radius)), maxX = Math.min(frame.width - template.width, Math.ceil(predictedX + radius));
  const minY = Math.max(0, Math.floor(predictedY - radius)), maxY = Math.min(frame.height - template.height, Math.ceil(predictedY + radius));
  let bestX = clamp(Math.round(predictedX), minX, maxX), bestY = clamp(Math.round(predictedY), minY, maxY), best = Infinity, bestDistance = Infinity;
  function score(left: number, top: number) {
    let error = 0, count = 0;
    for (let y = 0; y < template.height; y += 2) for (let x = 0; x < template.width; x += 2) { const delta = frame.data[(top + y) * frame.width + left + x] - template.data[y * template.width + x]; error += delta * delta; count++; }
    error /= count;
    const distance = (left - predictedX) ** 2 + (top - predictedY) ** 2;
    if (error < best || error === best && distance < bestDistance) { best = error; bestX = left; bestY = top; bestDistance = distance; }
  }
  for (let y = minY; y <= maxY; y += 2) for (let x = minX; x <= maxX; x += 2) score(x, y);
  const coarseX = bestX, coarseY = bestY;
  for (let y = Math.max(minY, coarseY - 2); y <= Math.min(maxY, coarseY + 2); y++) for (let x = Math.max(minX, coarseX - 2); x <= Math.min(maxX, coarseX + 2); x++) score(x, y);
  if (!Number.isFinite(best) || best > 3600) throw new TrackingError("subject-lost");
  return { x: clamp((bestX + template.anchorX) / (frame.width - 1), 0, 1), y: clamp((bestY + template.anchorY) / (frame.height - 1), 0, 1), confidence: clamp(1 - Math.sqrt(best) / 100, 0, 1) };
}

export function trackedCrop(point: TrackingPoint, sourceWidth: number, sourceHeight: number, width: number, height: number, fit: "contain" | "cover" = "cover", scale = 1): TrackingPoint {
  const base = fit === "cover" ? Math.max(width / sourceWidth, height / sourceHeight) : Math.min(width / sourceWidth, height / sourceHeight);
  const drawnWidth = sourceWidth * base * Math.max(1, scale), drawnHeight = sourceHeight * base * Math.max(1, scale);
  return { x: Math.abs(drawnWidth - width) < .01 ? .5 : clamp((drawnWidth * point.x - width / 2) / (drawnWidth - width), 0, 1), y: Math.abs(drawnHeight - height) < .01 ? .5 : clamp((drawnHeight * point.y - height / 2) / (drawnHeight - height), 0, 1) };
}

function waitForMedia(video: HTMLVideoElement, ready: () => boolean, action: () => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const events = ["loadeddata", "seeked", "canplay"];
    const cleanup = () => { clearTimeout(timer); events.forEach((event) => video.removeEventListener(event, check)); video.removeEventListener("error", fail); signal.removeEventListener("abort", abort); };
    const check = () => { if (ready()) { cleanup(); resolve(); } };
    const fail = () => { cleanup(); reject(new TrackingError("decode-failed")); };
    const abort = () => { cleanup(); reject(signal.reason ?? new DOMException("Cancelled", "AbortError")); };
    const timer = setTimeout(fail, 15000);
    events.forEach((event) => video.addEventListener(event, check)); video.addEventListener("error", fail); signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) { abort(); return; }
    try { action(); check(); } catch { fail(); }
  });
}

export async function trackSubject({ asset, clip, point, regionSize = .2, frame, signal, onProgress }: { asset: MediaAsset; clip: TimelineClip; point: TrackingPoint; regionSize?: number; frame?: ProjectFrame; signal: AbortSignal; onProgress?: (progress: number) => void }): Promise<TrackingResult> {
  const duration = clipDuration(clip);
  if (asset.kind === "audio" || asset.blob.size > 96 * 1024 * 1024 || asset.duration > 1200 || !Number.isFinite(duration) || duration <= 0 || duration > MAX_TRACKING_SECONDS) throw new TrackingError("source-too-large");
  if (signal.aborted) throw signal.reason ?? new DOMException("Cancelled", "AbortError");
  const video = document.createElement("video"), canvas = document.createElement("canvas"), url = URL.createObjectURL(asset.blob);
  video.muted = true; video.preload = "auto"; video.playsInline = true;
  video.style.cssText = "position:fixed;left:-10000px;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.appendChild(video);
  try {
    await waitForMedia(video, () => video.readyState >= 2 && video.videoWidth > 0, () => { video.src = url; video.load(); }, signal);
    const downscale = Math.min(192 / video.videoWidth, 144 / video.videoHeight, 1);
    canvas.width = Math.max(8, Math.round(video.videoWidth * downscale)); canvas.height = Math.max(8, Math.round(video.videoHeight * downscale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new TrackingError("decode-failed");
    const dimensions = frameDimensions(frame, asset);
    const sampleCount = Math.max(2, Math.ceil(duration * 2) + 1);
    const times = Array.from({ length: sampleCount }, (_, index) => Math.min(duration, index * duration / (sampleCount - 1)));
    const positions: MotionKeyframe[] = [];
    let template: TrackingTemplate | undefined, previous = point, smoothed = point, confidence = 0;
    onProgress?.(0);
    for (let index = 0; index < times.length; index++) {
      if (signal.aborted) throw signal.reason ?? new DOMException("Cancelled", "AbortError");
      const target = Math.min(asset.duration - .001, sourceAtClipTime(clip, Math.min(times[index], Math.max(0, duration - .02))));
      if (Math.abs(video.currentTime - target) > .001 || video.seeking) await waitForMedia(video, () => !video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - target) < .05, () => { video.currentTime = target; }, signal);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const pixels = toGrayFrame(context.getImageData(0, 0, canvas.width, canvas.height));
      if (!template) { template = createTrackingTemplate(pixels, point, regionSize); confidence += 1; }
      else { const match = matchTrackingTemplate(pixels, template, previous); previous = match; confidence += match.confidence; smoothed = { x: smoothed.x + (match.x - smoothed.x) * .8, y: smoothed.y + (match.y - smoothed.y) * .8 }; }
      const picture = resolveMotionKeyframes(clip.motion?.picture, times[index], { x: clip.framing?.x ?? .5, y: clip.framing?.y ?? .5, scale: clip.framing?.scale ?? 1, opacity: 1 });
      const crop = trackedCrop(smoothed, asset.width, asset.height, dimensions.width, dimensions.height, frame?.fit || "contain", picture.scale);
      positions.push({ time: times[index], ...crop, easing: "linear" });
      onProgress?.((index + 1) / times.length);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    const keyframes = positions.length <= 120 ? positions : Array.from({ length: 120 }, (_, index) => positions[Math.round(index * (positions.length - 1) / 119)]);
    return { keyframes, confidence: confidence / times.length, samples: times.length };
  } finally { video.pause(); video.removeAttribute("src"); video.load(); video.remove(); URL.revokeObjectURL(url); canvas.width = 0; canvas.height = 0; }
}
