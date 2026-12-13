import type { Branding, ClipFraming, MediaAsset, ProjectFrame } from "./model";
import { resolveMotionKeyframes } from "./motion";

export function frameDimensions(frame: ProjectFrame | undefined, asset: Pick<MediaAsset, "width" | "height"> | undefined, shortEdge = 720) {
  const aspect = frame?.aspect || "source";
  const ratio = aspect === "16:9" ? 16 / 9 : aspect === "9:16" ? 9 / 16 : aspect === "1:1" ? 1 : asset && asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 16 / 9;
  let width = ratio >= 1 ? shortEdge * ratio : shortEdge;
  let height = ratio >= 1 ? shortEdge : shortEdge / ratio;
  const scale = Math.min(1, 3840 / width, 2160 / height);
  width *= scale; height *= scale;
  return { width: Math.max(2, Math.round(width / 2) * 2), height: Math.max(2, Math.round(height / 2) * 2) };
}

/** Pan is a normalized position within the available space, including crop space. */
export function pictureRect(sourceWidth: number, sourceHeight: number, width: number, height: number, frame?: ProjectFrame, framing?: ClipFraming) {
  if (![sourceWidth, sourceHeight, width, height].every((value) => Number.isFinite(value) && value > 0)) return { x: 0, y: 0, width: 0, height: 0 };
  const base = frame?.fit === "cover" ? Math.max(width / sourceWidth, height / sourceHeight) : Math.min(width / sourceWidth, height / sourceHeight);
  const zoom = Math.max(1, Math.min(3, framing?.scale ?? 1));
  const drawnWidth = sourceWidth * base * zoom, drawnHeight = sourceHeight * base * zoom;
  return { x: (width - drawnWidth) * Math.max(0, Math.min(1, framing?.x ?? .5)), y: (height - drawnHeight) * Math.max(0, Math.min(1, framing?.y ?? .5)), width: drawnWidth, height: drawnHeight };
}

export function loadBrandImage(branding?: Branding, signal?: AbortSignal): Promise<HTMLImageElement | null> {
  if (!branding?.logoDataUrl) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const image = new Image();
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); image.onload = null; image.onerror = null; };
    const abort = () => { cleanup(); image.src = ""; reject(signal?.reason || new DOMException("Cancelled", "AbortError")); };
    const timer = setTimeout(() => { cleanup(); reject(new Error("logo-load-timeout")); }, 10000);
    image.onload = () => { cleanup(); resolve(image); };
    image.onerror = () => { cleanup(); reject(new Error("invalid-logo")); };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    image.src = branding.logoDataUrl!;
  });
}

export function drawBranding(context: CanvasRenderingContext2D, image: HTMLImageElement | null, branding: Branding | undefined, width: number, height: number, timelineTime = 0) {
  if (!image || !image.naturalWidth || !image.naturalHeight) return;
  const motion = resolveMotionKeyframes(branding?.keyframes, timelineTime, { x: branding?.logoX ?? .04, y: branding?.logoY ?? .04, scale: 1, opacity: 1 });
  const scale = Math.min(width * (branding?.logoWidth ?? .15) * motion.scale / image.naturalWidth, height * .3 * motion.scale / image.naturalHeight, width / image.naturalWidth, height / image.naturalHeight);
  const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
  const x = Math.min(width - w, Math.max(0, motion.x * width));
  const y = Math.min(height - h, Math.max(0, motion.y * height));
  context.save(); context.filter = "none"; context.globalAlpha = motion.opacity;
  context.drawImage(image, x, y, w, h); context.restore();
}
