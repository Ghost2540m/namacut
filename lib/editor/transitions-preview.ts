import { playbackRateAtClipTime, sourceAtClipTime, timelineEntries, transitionAtTime, type MediaAsset, type OverlayClip, type ProjectFrame, type TimelineClip } from "./model";
import { drawStyledFrame } from "./appearance";
import { drawTransition, transitionWeights } from "./transitions";
import { getPreviewClipGain } from "./audio-analysis";

export type TransitionPreview = { sync(time: number, playing: boolean): void; draw(context: CanvasRenderingContext2D, time: number, width: number, height: number, frame?: ProjectFrame): void; dispose(): void };

export function createTransitionPreview(assets: MediaAsset[], clips: TimelineClip[], onError: (name: string) => void, onReady?: () => void, overlays: OverlayClip[] = []): TransitionPreview {
  if (!timelineEntries(clips).some((entry) => entry.overlap > 0)) return { sync() {}, draw() {}, dispose() {} };
  const media = document.createElement("video"); media.preload = "auto"; media.playsInline = true; media.tabIndex = -1; media.setAttribute("aria-hidden", "true");
  media.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.appendChild(media);
  const urls = new Map<string, string>(), canvas = document.createElement("canvas"), scratch = document.createElement("canvas");
  let disposed = false, selectedId = "", pendingPlay = false, reported = false;
  const entries = timelineEntries(clips);
  const audioProject = { assets, clips, overlays };
  const ready = () => { if (!disposed) onReady?.(); };
  const fail = () => { if (!disposed && !reported) { reported = true; onError(clips.find((clip) => clip.id === selectedId)?.name || "transition"); } };
  media.addEventListener("loadeddata", ready); media.addEventListener("seeked", ready); media.addEventListener("error", fail);
  return {
    sync(time, playing) {
      if (disposed) return;
      const transition = transitionAtTime(clips, time);
      const upcoming = transition || entries.map((outgoing) => ({ outgoing, incoming: entries[outgoing.index + 1] })).find(({ outgoing }) => outgoing.overlap > 0 && time < outgoing.end && time >= outgoing.end - outgoing.overlap - 1);
      const incoming = upcoming?.incoming;
      if (!incoming) { media.pause(); media.volume = 0; return; }
      const asset = assets.find((item) => item.id === incoming.clip.assetId);
      if (!asset) return;
      if (selectedId !== incoming.clip.id) {
        media.pause(); selectedId = incoming.clip.id; reported = false;
        let url = urls.get(asset.id); if (!url) { url = URL.createObjectURL(asset.blob); urls.set(asset.id, url); }
        media.src = url;
      }
      const elapsed = Math.max(0, time - incoming.start), target = sourceAtClipTime(incoming.clip, elapsed);
      media.playbackRate = playbackRateAtClipTime(incoming.clip, elapsed);
      if (media.readyState >= 1 && !media.seeking && Math.abs(media.currentTime - target) > (playing ? .12 : .01)) media.currentTime = target;
      media.volume = transition && playing && !media.seeking ? getPreviewClipGain(audioProject, incoming.clip, target, time) * transitionWeights(transition.type, transition.progress).incoming : 0;
      if (transition && playing && !incoming.clip.playback?.freeze && media.readyState >= 2 && !media.seeking && media.paused && !pendingPlay) {
        pendingPlay = true;
        // Pausing or selecting another source can interrupt a pending play promise.
        void media.play().catch((reason: unknown) => { if (!(reason && typeof reason === "object" && "name" in reason && reason.name === "AbortError")) fail(); }).finally(() => { pendingPlay = false; });
      }
      else if (!transition || !playing || incoming.clip.playback?.freeze) media.pause();
    },
    draw(context, time, width, height, frame) {
      const transition = transitionAtTime(clips, time);
      if (disposed || !transition || selectedId !== transition.incoming.clip.id || media.readyState < 2 || media.seeking) return;
      if (canvas.width !== width) canvas.width = width; if (canvas.height !== height) canvas.height = height;
      const offscreen = canvas.getContext("2d"); if (!offscreen) return;
      drawStyledFrame(offscreen, media, transition.incoming.clip, width, height, media.currentTime, frame, Math.max(0, time - transition.incoming.start));
      drawTransition(context, canvas, transition.type, transition.progress, width, height, scratch);
    },
    dispose() {
      disposed = true; media.pause(); media.removeEventListener("loadeddata", ready); media.removeEventListener("seeked", ready); media.removeEventListener("error", fail); media.removeAttribute("src"); media.load(); media.remove(); urls.forEach((url) => URL.revokeObjectURL(url));
    },
  };
}
