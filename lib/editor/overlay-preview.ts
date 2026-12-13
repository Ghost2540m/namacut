import { clipDuration, playbackRateAtClipTime, sourceAtClipTime, type MediaAsset, type OverlayClip, type TimelineClip } from "./model";
import { drawStyledFrame } from "./appearance";
import { getPreviewClipGain, prepareVoiceAnalysis } from "./audio-analysis";

export type OverlayPreview = {
  sync: (time: number, playing: boolean) => void;
  draw: (context: CanvasRenderingContext2D, time: number, width: number, height: number) => void;
  dispose: () => void;
};

/** Secondary media shares the base timeline clock; it never changes its length. */
export function createOverlayPreview(assets: MediaAsset[], clips: OverlayClip[], onError: (name: string) => void, onReady?: () => void, baseClips: TimelineClip[] = []): OverlayPreview {
  let disposed = false;
  const audioProject = { assets, clips: baseClips, overlays: clips };
  void prepareVoiceAnalysis(assets, baseClips, clips).then(() => { if (!disposed) onReady?.(); }).catch(() => undefined);
  const urls = new Map<string, string>();
  const items = clips.flatMap((clip) => {
    const asset = assets.find((item) => item.id === clip.assetId);
    if (!asset) return [];
    let url = urls.get(asset.id);
    if (!url) { url = URL.createObjectURL(asset.blob); urls.set(asset.id, url); }
    const media = document.createElement("video");
    media.preload = "auto";
    media.playsInline = true;
    media.setAttribute("aria-hidden", "true");
    media.tabIndex = -1;
    media.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
    media.src = url;
    media.volume = clip.volume;
    document.body.appendChild(media);
    const canvas = document.createElement("canvas");
    let reported = false;
    const fail = () => { if (!disposed && !reported) { reported = true; onError(asset.name); } };
    const ready = () => { if (!disposed) onReady?.(); };
    media.addEventListener("error", fail);
    media.addEventListener("loadeddata", ready);
    media.addEventListener("seeked", ready);
    return [{ clip, asset, media, canvas, fail, ready, pendingPlay: false }];
  });
  return {
    sync(time, playing) {
      if (disposed) return;
      for (const item of items) {
        const { clip, media } = item;
        const offset = time - clip.start;
        if (offset < 0 || offset >= clipDuration(clip)) { media.pause(); continue; }
        const target = sourceAtClipTime(clip, offset);
        media.playbackRate = playbackRateAtClipTime(clip, offset);
        media.volume = getPreviewClipGain(audioProject, clip, target, time);
        if (media.readyState >= 1 && !media.seeking && Math.abs(media.currentTime - target) > (playing ? 0.18 : 0.025)) media.currentTime = target;
        if (playing && !clip.playback?.freeze && media.readyState >= 2 && media.paused && !item.pendingPlay) {
          item.pendingPlay = true;
          void media.play().catch((reason: unknown) => { if (!(reason && typeof reason === "object" && "name" in reason && reason.name === "AbortError")) item.fail(); }).finally(() => { item.pendingPlay = false; });
        } else if (!playing || clip.playback?.freeze) media.pause();
      }
    },
    draw(context, time, width, height) {
      if (disposed) return;
      for (const { clip, asset, media, canvas } of items) {
        if (asset.kind === "audio" || time < clip.start || time >= clip.start + clipDuration(clip) || media.readyState < 2) continue;
        const x = (clip.x ?? 0.64) * width;
        const y = (clip.y ?? 0.04) * height;
        if (x >= width || y >= height) continue;
        const scale = Math.min(width * (clip.width ?? 0.32) / asset.width, (width - x) / asset.width, (height - y) / asset.height);
        const boxWidth = Math.max(1, Math.round(asset.width * scale));
        const boxHeight = Math.max(1, Math.round(asset.height * scale));
        if (canvas.width !== boxWidth) canvas.width = boxWidth;
        if (canvas.height !== boxHeight) canvas.height = boxHeight;
        const offscreen = canvas.getContext("2d");
        if (!offscreen) continue;
        drawStyledFrame(offscreen, media, clip, boxWidth, boxHeight, sourceAtClipTime(clip, time - clip.start), undefined, time - clip.start);
        context.drawImage(canvas, x, y);
      }
    },
    dispose() {
      disposed = true;
      for (const { media, fail, ready } of items) { media.pause(); media.removeEventListener("error", fail); media.removeEventListener("loadeddata", ready); media.removeEventListener("seeked", ready); media.removeAttribute("src"); media.load(); media.remove(); }
      urls.forEach((url) => URL.revokeObjectURL(url));
    },
  };
}
