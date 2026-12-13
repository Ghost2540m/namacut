import { exportTimeline, getSupportedExportFormats } from "./export-video";
import { frameDimensions } from "./framing";
import { readMedia } from "./media";
import type { MediaAsset } from "./model";
import { savePreviewProxy } from "./proxy-storage";

/** Derived cache only. Neither source Blobs nor exported project assets are replaced. */
export async function generatePreviewProxy(projectId: string, asset: MediaAsset, signal: AbortSignal, onProgress: (progress: number) => void) {
  if (asset.kind === "audio") throw new Error("video-required");
  const format = getSupportedExportFormats()[0];
  if (!format) throw new Error("encoder-unavailable");
  const dimensions = frameDimensions(undefined, asset, 240);
  const blob = await exportTimeline({ clips: [{ id: "proxy-source", assetId: asset.id, name: asset.name, inPoint: 0, outPoint: asset.duration, volume: 1 }], assets: [asset], ...dimensions, format, videoBitsPerSecond: 600000, audioBitsPerSecond: 64000, signal, onProgress });
  if (signal.aborted) throw signal.reason;
  const decoded = await readMedia(new File([blob], `proxy.${format}`, { type: blob.type }));
  if (signal.aborted) throw signal.reason;
  if (Math.abs(decoded.duration - asset.duration) > .3) throw new Error("proxy-duration-mismatch");
  return savePreviewProxy(projectId, asset, blob, decoded.width, decoded.height);
}
