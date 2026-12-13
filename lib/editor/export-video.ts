import { clipDuration, clipTimeAtSource, playbackRateAtClipTime, sourceAtClipTime, effectiveTransitionDuration, isValidClipPlayback, isValidClipTransition, timelineEntries, timelineDuration, transitionAtTime, isValidBranding, isValidClipAudio, isValidClipFraming, isValidProjectFrame, isValidSubtitles, isValidSubtitleStyle, type Branding, type MediaAsset, type OverlayClip, type ProjectFrame, type SubtitleCue, type SubtitleStyle, type TimelineClip } from "./model";
import { drawStyledFrame, getClipFilter } from "./appearance";
import { drawBranding, loadBrandImage } from "./framing";
import { drawSubtitles } from "./subtitles";
import { drawTransition, getTransitionBaseGain, transitionWeights } from "./transitions";
import { buildVoiceCues, getTimelineAudioGain } from "./audio";
import { getCachedAudioAnalysis, prepareVoiceAnalysis } from "./audio-analysis";

export type ExportFormat = "webm" | "mp4";

const EXPORT_MIME_TYPES: Record<ExportFormat, readonly string[]> = {
  webm: ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"],
  mp4: [
    // H.264 constrained-baseline level 4 accommodates landscape/portrait 1080p.
    "video/mp4;codecs=avc1.424028,mp4a.40.2",
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4;codecs=avc1,opus",
    "video/mp4",
  ],
};

function hasExportApis() {
  return typeof window !== "undefined" && typeof MediaRecorder !== "undefined" &&
    typeof MediaRecorder.isTypeSupported === "function" && typeof AudioContext !== "undefined" &&
    typeof HTMLCanvasElement !== "undefined" && typeof HTMLCanvasElement.prototype.captureStream === "function";
}

function supportedMimeType(format: ExportFormat) {
  if (!hasExportApis()) return undefined;
  return EXPORT_MIME_TYPES[format].find((type) => MediaRecorder.isTypeSupported(type));
}

/** Capability checks do not guarantee that a device has enough encoding resources. */
export function canExportFormat(format: ExportFormat): boolean {
  return (format === "webm" || format === "mp4") && Boolean(supportedMimeType(format));
}

export function getSupportedExportFormats(): ExportFormat[] {
  return (["webm", "mp4"] as const).filter(canExportFormat);
}

export type ExportVideoErrorCode =
  | "unsupported-browser"
  | "unsupported-format"
  | "invalid-timeline"
  | "unsupported-media"
  | "media-load-timeout"
  | "media-seek-timeout"
  | "audio-unavailable"
  | "export-failed"
  | "export-tab-hidden";

export class ExportVideoError extends Error {
  constructor(public readonly code: ExportVideoErrorCode, message: string) {
    super(message);
    this.name = "ExportVideoError";
  }
}

export type ExportTimelineOptions = {
  clips: TimelineClip[];
  overlays?: OverlayClip[];
  assets: MediaAsset[];
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
  width?: number;
  height?: number;
  format?: ExportFormat;
  frame?: ProjectFrame;
  captions?: SubtitleCue[];
  subtitleStyle?: SubtitleStyle;
  branding?: Branding;
  videoBitsPerSecond?: number;
  audioBitsPerSecond?: number;
};

const FRAMES_PER_SECOND = 30;
const MEDIA_TIMEOUT_MS = 30_000;
const SEEK_TIMEOUT_MS = 15_000;
const STALL_TIMEOUT_MS = 15_000;

type OverlayRuntime = {
  clip: OverlayClip;
  asset: MediaAsset;
  media: HTMLVideoElement | HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  running: boolean;
  canvas?: HTMLCanvasElement;
  context?: CanvasRenderingContext2D;
};

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("Video export was cancelled.", "AbortError");
}

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw abortReason(signal);
}

function waitForMedia(
  video: HTMLMediaElement,
  ready: () => boolean,
  events: string[],
  signal: AbortSignal,
  timeoutMs: number,
  timeoutCode: ExportVideoErrorCode,
  action?: () => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    function cleanup() {
      if (timeout !== undefined) clearTimeout(timeout);
      events.forEach((event) => video.removeEventListener(event, check));
      video.removeEventListener("error", onError);
      signal.removeEventListener("abort", onAbort);
    }
    function finish(error?: Error) {
      cleanup();
      if (error) reject(error);
      else resolve();
    }
    function check() {
      if (ready()) finish();
    }
    function onError() {
      finish(new ExportVideoError("unsupported-media", "This video could not be decoded. Try a different source file."));
    }
    function onAbort() { finish(abortReason(signal)); }

    events.forEach((event) => video.addEventListener(event, check));
    video.addEventListener("error", onError);
    signal.addEventListener("abort", onAbort, { once: true });
    const timeout = setTimeout(() => finish(new ExportVideoError(timeoutCode, "The browser took too long to prepare the video.")), timeoutMs);
    if (signal.aborted) { onAbort(); return; }
    try { action?.(); check(); } catch (error) {
      finish(error instanceof Error ? error : new ExportVideoError("unsupported-media", "This video could not be prepared."));
    }
  });
}

function waitForRecorder(
  recorder: MediaRecorder,
  event: "start" | "pause" | "resume",
  signal: AbortSignal,
  action: () => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    function cleanup() {
      if (timeout !== undefined) clearTimeout(timeout);
      recorder.removeEventListener(event, onReady);
      signal.removeEventListener("abort", onAbort);
    }
    function onReady() { cleanup(); resolve(); }
    function onAbort() { cleanup(); reject(abortReason(signal)); }
    recorder.addEventListener(event, onReady, { once: true });
    signal.addEventListener("abort", onAbort, { once: true });
    const timeout = setTimeout(() => {
      cleanup();
      reject(new ExportVideoError("export-failed", "The browser recorder did not respond."));
    }, 5_000);
    if (signal.aborted) { onAbort(); return; }
    try { action(); } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

function dimension(value: number, max: number) {
  if (!Number.isFinite(value) || value < 16 || value > max) {
    throw new ExportVideoError("invalid-timeline", "The export resolution is not supported.");
  }
  return Math.floor(value / 2) * 2;
}

/**
 * Some browsers advertise AAC but lack a working platform AAC encoder. Probe
 * actual MP4 encoding before rendering the timeline; keep the requested MP4
 * container while negotiating the codecs and never return a relabeled WebM.
 */
function probeRecorder(
  stream: MediaStream,
  mimeType: string,
  bitrates: { videoBitsPerSecond: number; audioBitsPerSecond: number },
  signal: AbortSignal,
  draw: () => void,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let recorder: MediaRecorder;
    try { recorder = new MediaRecorder(stream, { mimeType, ...bitrates }); } catch { resolve(false); return; }
    let frame = 0;
    let bytes = 0;
    let failed = false;
    let settled = false;
    let stopTimer: ReturnType<typeof setTimeout> | undefined;
    function finish(supported: boolean, error?: Error) {
      if (settled) return;
      settled = true;
      if (stopTimer !== undefined) clearTimeout(stopTimer);
      if (deadline !== undefined) clearTimeout(deadline);
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", onAbort);
      recorder.ondataavailable = null;
      recorder.onerror = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") { try { recorder.stop(); } catch { /* A failed encoder can already be stopping. */ } }
      if (error) reject(error);
      else resolve(supported);
    }
    function onAbort() { finish(false, abortReason(signal)); }
    function tick() {
      if (settled) return;
      try { draw(); } catch { finish(false); return; }
      frame = requestAnimationFrame(tick);
    }
    recorder.ondataavailable = (event) => { bytes += event.data.size; };
    recorder.onerror = () => { failed = true; };
    recorder.onstop = () => finish(!failed && bytes > 0);
    const deadline = setTimeout(() => finish(false), 2_000);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) { onAbort(); return; }
    try {
      recorder.start(100);
      frame = requestAnimationFrame(tick);
      stopTimer = setTimeout(() => {
        if (recorder.state === "inactive") finish(!failed && bytes > 0);
        else { try { recorder.stop(); } catch { finish(false); } }
      }, 200);
    } catch { finish(false); }
  });
}

/**
 * Records the trimmed sequential timeline to the requested container at up to 30 fps.
 * Export runs in real time and requires a visible tab. No file is uploaded.
 * This is a browser recorder, so cut timing is approximate, not frame accurate.
 */
export async function exportTimeline(options: ExportTimelineOptions): Promise<Blob> {
  if (!hasExportApis()) {
    throw new ExportVideoError("unsupported-browser", "This browser cannot export video. Use a current desktop Chrome, Edge, or Firefox browser.");
  }
  const format = options.format ?? "webm";
  if (format !== "webm" && format !== "mp4") throw new ExportVideoError("unsupported-format", "Choose a supported video export format.");
  let mimeType = supportedMimeType(format);
  if (!mimeType) throw new ExportVideoError("unsupported-format", `This browser cannot record ${format.toUpperCase()}. Choose another supported format or browser.`);

  const assets = new Map(options.assets.map((asset) => [asset.id, asset]));
  for (const [value, min, max] of [[options.videoBitsPerSecond, 100_000, 20_000_000], [options.audioBitsPerSecond, 32_000, 320_000]]) { if (value !== undefined && (!Number.isFinite(value) || value < min! || value > max!)) throw new ExportVideoError("invalid-timeline", "Unsupported encoding bitrate."); }
  if (options.clips.some((clip) => clip.transition !== undefined && !isValidClipTransition(clip.transition))) throw new ExportVideoError("invalid-timeline", "Invalid transition settings.");
  if ([...options.clips, ...(options.overlays || [])].some((clip) => clip.playback !== undefined && (!isValidClipPlayback(clip.playback) || clip.playback.freeze && (clip.playback.freeze.at < clip.inPoint || clip.playback.freeze.at >= clip.outPoint)))) throw new ExportVideoError("invalid-timeline", "Invalid playback settings.");
  if ((options.frame !== undefined && !isValidProjectFrame(options.frame)) ||
    (options.captions !== undefined && !isValidSubtitles(options.captions)) ||
    (options.subtitleStyle !== undefined && !isValidSubtitleStyle(options.subtitleStyle)) ||
    (options.branding !== undefined && !isValidBranding(options.branding)) ||
    [...options.clips, ...(options.overlays || [])].some((clip) => (clip.audio !== undefined && !isValidClipAudio(clip.audio)) || (clip.framing !== undefined && !isValidClipFraming(clip.framing)))) throw new ExportVideoError("invalid-timeline", "Invalid frame, caption, branding or audio settings.");
  const clips = options.clips.map((clip) => ({ ...clip }));
  if (!clips.length || clips.some((clip) => {
    const asset = assets.get(clip.assetId);
    return !asset || asset.kind === "audio" || !(asset.blob instanceof Blob) || !asset.blob.size ||
      !Number.isFinite(asset.duration) || asset.duration <= 0 ||
      !Number.isFinite(clip.inPoint) || !Number.isFinite(clip.outPoint) ||
      clip.inPoint < 0 || clip.outPoint - clip.inPoint < 0.03 ||
      clip.outPoint > asset.duration + 0.05 ||
      !Number.isFinite(clip.volume) || clip.volume < 0 || clip.volume > 1;
  })) {
    throw new ExportVideoError("invalid-timeline", "Add valid video clips to the timeline before exporting.");
  }
  const width = dimension(options.width ?? 1280, 3840);
  const height = dimension(options.height ?? 720, 2160);
  const entries = timelineEntries(clips);
  const duration = timelineDuration(clips);
  const overlays = (options.overlays || []).map((clip) => ({ ...clip }));
  const voices = buildVoiceCues(clips, overlays);
  const audioAnalysis = (assetId: string) => { const asset = assets.get(assetId); return asset ? getCachedAudioAnalysis(asset) : null; };
  if (overlays.length > 32 || overlays.some((clip) => {
    const asset = assets.get(clip.assetId);
    return !asset || !(asset.blob instanceof Blob) || !asset.blob.size ||
      !Number.isFinite(asset.duration) || asset.duration <= 0 ||
      !Number.isFinite(clip.start) || clip.start < 0 ||
      !Number.isFinite(clip.inPoint) || !Number.isFinite(clip.outPoint) ||
      clip.inPoint < 0 || clip.outPoint - clip.inPoint < 0.03 || clip.outPoint > asset.duration + 0.05 ||
      !Number.isFinite(clip.volume) || clip.volume < 0 || clip.volume > 1 ||
      [clip.x, clip.y, clip.width].some((value) => value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) ||
      clip.width === 0;
  })) throw new ExportVideoError("invalid-timeline", "Add valid secondary clips before exporting. A maximum of 32 secondary clips can be exported at once.");
  const operation = new AbortController();
  const signal = operation.signal;
  const relayAbort = () => operation.abort(options.signal?.reason ?? new DOMException("Video export was cancelled.", "AbortError"));
  options.signal?.addEventListener("abort", relayAbort, { once: true });
  if (options.signal?.aborted) relayAbort();

  const objectUrls = new Map<string, string>();
  let audio: AudioContext | undefined;
  let audioSource: MediaElementAudioSourceNode | undefined;
  let gain: GainNode | undefined;
  let destination: MediaStreamAudioDestinationNode | undefined;
  let videoStream: MediaStream | undefined;
  let recordingStream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let finalizing = false;
  let stopTimeout: ReturnType<typeof setTimeout> | undefined;
  let activeSource = "";
  let renderingClip = clips[0];
  let renderingSourceStart = clips[0].inPoint;
  let renderingElapsedStart = 0;
  let freezeStartedAt = 0;
  let completed = 0;
  let playbackActive = false;
  const overlayRuntimes: OverlayRuntime[] = [];
  let transitionRuntime: OverlayRuntime | undefined;
  const transitionScratch = document.createElement("canvas");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  const video = document.createElement("video");
  video.preload = "auto";
  video.playsInline = true;
  video.disablePictureInPicture = true;
  video.tabIndex = -1;
  video.setAttribute("aria-hidden", "true");
  video.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;pointer-events:none;opacity:0";

  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      operation.abort(new ExportVideoError("export-tab-hidden", "Keep this tab visible while exporting. The export was stopped; you can start it again."));
    }
  };
  const stopAfterAbort = () => {
    video.pause();
    pauseOverlays();
    if (gain && audio && audio.state !== "closed") gain.gain.setValueAtTime(0, audio.currentTime);
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };

  function setOverlayGain(runtime: OverlayRuntime, value: number) {
    if (audio && audio.state !== "closed" && runtime.gain.gain.value !== value) runtime.gain.gain.setValueAtTime(value, audio.currentTime);
  }

  function pauseOverlays() {
    if (transitionRuntime) { transitionRuntime.media.pause(); transitionRuntime.running = false; setOverlayGain(transitionRuntime, 0); }
    overlayRuntimes.forEach((runtime) => {
      runtime.media.pause();
      runtime.running = false;
      setOverlayGain(runtime, 0);
    });
  }

  function overlayIsActive(clip: OverlayClip, time: number) {
    return time >= clip.start && time < Math.min(duration, clip.start + clipDuration(clip));
  }

  function renderingElapsed() {
    return renderingClip.playback?.freeze ? Math.min(clipDuration(renderingClip), renderingElapsedStart + (playbackActive ? Math.max(0, (performance.now() - freezeStartedAt) / 1000) : 0)) : clipTimeAtSource(renderingClip, video.currentTime);
  }

  try {
    throwIfAborted(signal);
    onVisibilityChange();
    throwIfAborted(signal);
    if (!context) throw new ExportVideoError("unsupported-browser", "A video rendering surface could not be created.");
    if (!("filter" in context) && clips.some((clip) => getClipFilter(clip) !== "none")) throw new ExportVideoError("unsupported-browser", "This browser cannot render the selected color adjustments. Choose a browser with canvas filter support.");
    document.addEventListener("visibilitychange", onVisibilityChange);
    signal.addEventListener("abort", stopAfterAbort, { once: true });
    document.body.appendChild(video);

    // Resume before any media-loading await to preserve the export button's gesture.
    try {
      audio = new AudioContext();
      const resume = audio.resume();
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          cleanup();
          reject(new ExportVideoError("audio-unavailable", "Audio processing could not start. Try exporting again from the export button."));
        }, 5_000);
        function cleanup() { clearTimeout(timeout); signal.removeEventListener("abort", onAbort); }
        function onAbort() { cleanup(); reject(abortReason(signal)); }
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) { onAbort(); return; }
        resume.then(() => { cleanup(); resolve(); }, (error) => { cleanup(); reject(error); });
      });
      if (audio.state !== "running") throw new Error("Audio context is not running.");
      destination = audio.createMediaStreamDestination();
      gain = audio.createGain();
      gain.gain.value = 0;
      audioSource = audio.createMediaElementSource(video);
      audioSource.connect(gain);
      gain.connect(destination);
    } catch (error) {
      if (signal.aborted) throw abortReason(signal);
      if (error instanceof ExportVideoError) throw error;
      throw new ExportVideoError("audio-unavailable", "Audio processing could not start. No silent export was created; try again in a supported desktop browser.");
    }

    await prepareVoiceAnalysis(options.assets, clips, overlays, signal);
    const logo = await loadBrandImage(options.branding, signal);
    throwIfAborted(signal);

    if (entries.some((entry) => entry.overlap > 0)) {
      const media = document.createElement("video"); media.preload = "auto"; media.playsInline = true;
      media.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
      media.setAttribute("aria-hidden", "true"); media.tabIndex = -1; document.body.appendChild(media);
      const source = audio.createMediaElementSource(media), transitionGain = audio.createGain(); transitionGain.gain.value = 0;
      source.connect(transitionGain).connect(destination);
      const picture = document.createElement("canvas"); picture.width = width; picture.height = height;
      transitionRuntime = { clip: { ...clips[0], start: 0 }, asset: assets.get(clips[0].assetId)!, media, source, gain: transitionGain, running: false, canvas: picture, context: picture.getContext("2d") || undefined };
      media.addEventListener("error", () => operation.abort(new ExportVideoError("unsupported-media", "A transition source could not be decoded.")));
    }

    // Decode and connect secondary media before recording starts, so a failed
    // audio/video overlay cannot quietly disappear from an otherwise valid export.
    for (const clip of overlays) {
      if (clip.start >= duration) continue;
      throwIfAborted(signal);
      const asset = assets.get(clip.assetId)!;
      const media = asset.kind === "audio" ? document.createElement("audio") : document.createElement("video");
      media.preload = "auto";
      media.setAttribute("playsinline", "");
      media.setAttribute("aria-hidden", "true");
      media.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;pointer-events:none;opacity:0";
      document.body.appendChild(media);
      const source = audio.createMediaElementSource(media);
      const overlayGain = audio.createGain();
      overlayGain.gain.value = 0;
      source.connect(overlayGain);
      overlayGain.connect(destination);
      const runtime: OverlayRuntime = { clip, asset, media, source, gain: overlayGain, running: false };
      overlayRuntimes.push(runtime);
      if (asset.kind !== "audio") {
        runtime.canvas = document.createElement("canvas");
        runtime.context = runtime.canvas.getContext("2d", { alpha: false }) || undefined;
        if (!runtime.context) throw new ExportVideoError("unsupported-browser", "The secondary video rendering surface could not be created.");
        if (!("filter" in runtime.context) && getClipFilter(clip) !== "none") throw new ExportVideoError("unsupported-browser", "This browser cannot render the selected secondary-clip color adjustments.");
      }
      let objectUrl = objectUrls.get(clip.assetId);
      if (!objectUrl) { objectUrl = URL.createObjectURL(asset.blob); objectUrls.set(clip.assetId, objectUrl); }
      const sourceUrl = objectUrl;
      await waitForMedia(media, () => media.readyState >= 2, ["loadeddata", "canplay"], signal, MEDIA_TIMEOUT_MS, "media-load-timeout", () => {
        media.src = sourceUrl;
        media.load();
      });
      if (media instanceof HTMLVideoElement && (!media.videoWidth || !media.videoHeight)) throw new ExportVideoError("unsupported-media", "One of the secondary video files has no decodable picture.");
      if (Number.isFinite(media.duration) && (clip.inPoint >= media.duration || clip.outPoint > media.duration + 0.1)) {
        throw new ExportVideoError("invalid-timeline", "A secondary clip extends beyond its source media.");
      }
      const initialSource = sourceAtClipTime(clip, 0);
      if (Math.abs(media.currentTime - initialSource) > 0.001 || media.seeking) {
        await waitForMedia(media, () => !media.seeking && media.readyState >= 2 && Math.abs(media.currentTime - initialSource) < 0.08, ["seeked", "loadeddata", "canplay", "timeupdate"], signal, SEEK_TIMEOUT_MS, "media-seek-timeout", () => { media.currentTime = initialSource; });
      }
      media.addEventListener("error", () => operation.abort(new ExportVideoError("unsupported-media", "One of the secondary clips could not be decoded during export.")), { once: true });
    }

    async function prepareOverlays(time: number) {
      pauseOverlays();
      for (const runtime of overlayRuntimes) {
        if (!overlayIsActive(runtime.clip, time)) continue;
        const desired = sourceAtClipTime(runtime.clip, time - runtime.clip.start);
        const media = runtime.media;
        if (Math.abs(media.currentTime - desired) > 0.001 || media.seeking) {
          await waitForMedia(media, () => !media.seeking && media.readyState >= 2 && Math.abs(media.currentTime - desired) < 0.08, ["seeked", "loadeddata", "canplay", "timeupdate"], signal, SEEK_TIMEOUT_MS, "media-seek-timeout", () => { media.currentTime = desired; });
        }
      }
    }

    function drawOverlays(time: number) {
      if (!context) return;
      for (const runtime of overlayRuntimes) {
        const { clip, media } = runtime;
        if (!overlayIsActive(clip, time)) {
          if (runtime.running) { media.pause(); runtime.running = false; }
          setOverlayGain(runtime, 0);
          continue;
        }
        const elapsed = time - clip.start, desired = sourceAtClipTime(clip, elapsed);
        media.playbackRate = playbackRateAtClipTime(clip, elapsed);
        if (playbackActive) {
          // Seek only when entering a secondary clip or recovering real drift;
          // continuously seeking would prevent playback and mute its audio.
          if (!media.seeking && Math.abs(media.currentTime - desired) > 0.18) media.currentTime = desired;
          if (clip.playback?.freeze) { media.pause(); runtime.running = false; }
          else if (!runtime.running) {
            runtime.running = true;
            void media.play().catch(() => operation.abort(new ExportVideoError("unsupported-media", "A secondary media clip could not start playing. Retry from the export button.")));
          }
          if (!clip.playback?.freeze && media.ended && media.currentTime < clip.outPoint - 0.15) operation.abort(new ExportVideoError("unsupported-media", "A secondary media clip ended before its trim point."));
          setOverlayGain(runtime, media.seeking ? 0 : getTimelineAudioGain(clip, desired, time, voices, audioAnalysis));
        } else setOverlayGain(runtime, 0);
        if (!(media instanceof HTMLVideoElement) || media.readyState < 2 || media.seeking || !runtime.context || !runtime.canvas) continue;
        const x = (clip.x ?? 0.64) * width;
        const y = (clip.y ?? 0.04) * height;
        if (x >= width || y >= height) continue;
        const scale = Math.min(((clip.width ?? 0.32) * width) / media.videoWidth, (width - x) / media.videoWidth, (height - y) / media.videoHeight);
        const pipWidth = Math.max(1, Math.round(media.videoWidth * scale));
        const pipHeight = Math.max(1, Math.round(media.videoHeight * scale));
        if (runtime.canvas.width !== pipWidth) runtime.canvas.width = pipWidth;
        if (runtime.canvas.height !== pipHeight) runtime.canvas.height = pipHeight;
        drawStyledFrame(runtime.context, media, clip, pipWidth, pipHeight, media.currentTime, undefined, elapsed);
        context.drawImage(runtime.canvas, x, y, pipWidth, pipHeight);
      }
    }

    async function prepareTransition(index: number) {
      if (!transitionRuntime || !entries[index].overlap) return;
      const next = entries[index + 1], runtime = transitionRuntime, asset = assets.get(next.clip.assetId)!;
      runtime.clip = { ...next.clip, start: next.start }; runtime.asset = asset;
      let url = objectUrls.get(asset.id); if (!url) { url = URL.createObjectURL(asset.blob); objectUrls.set(asset.id, url); }
      const sourceUrl = url;
      await waitForMedia(runtime.media, () => runtime.media.readyState >= 2, ["loadeddata", "canplay"], signal, MEDIA_TIMEOUT_MS, "media-load-timeout", () => { runtime.media.src = sourceUrl; runtime.media.load(); });
      const initialSource = sourceAtClipTime(next.clip, 0);
      if (Math.abs(runtime.media.currentTime - initialSource) > .001 || runtime.media.seeking) await waitForMedia(runtime.media, () => !runtime.media.seeking && runtime.media.readyState >= 2 && Math.abs(runtime.media.currentTime - initialSource) < .08, ["seeked", "loadeddata", "canplay"], signal, SEEK_TIMEOUT_MS, "media-seek-timeout", () => { runtime.media.currentTime = initialSource; });
    }
    function drawBoundary(time: number) {
      const transition = transitionAtTime(clips, time), runtime = transitionRuntime;
      if (!transition || !runtime || !runtime.context || !runtime.canvas || !context) return;
      const elapsed = time - transition.incoming.start, desired = sourceAtClipTime(transition.incoming.clip, elapsed);
      const media = runtime.media;
      media.playbackRate = playbackRateAtClipTime(transition.incoming.clip, elapsed);
      if (!media.seeking && Math.abs(media.currentTime - desired) > .12) media.currentTime = desired;
      if (transition.incoming.clip.playback?.freeze) { media.pause(); runtime.running = false; }
      else if (playbackActive && !runtime.running) { runtime.running = true; void media.play().catch(() => operation.abort(new ExportVideoError("unsupported-media", "A transition could not start playing."))); }
      setOverlayGain(runtime, playbackActive && !media.seeking ? getTimelineAudioGain(transition.incoming.clip, desired, time, voices, audioAnalysis) * transitionWeights(transition.type, transition.progress).incoming : 0);
      if (!(media instanceof HTMLVideoElement) || media.readyState < 2) return;
      drawStyledFrame(runtime.context, media, transition.incoming.clip, width, height, media.currentTime, options.frame, elapsed);
      drawTransition(context, runtime.canvas, transition.type, transition.progress, width, height, transitionScratch);
    }

    function drawFrame() {
      if (!context) return;
      const elapsed = renderingElapsed(), timelineTime = completed + Math.max(0, elapsed - renderingElapsedStart);
      video.playbackRate = playbackRateAtClipTime(renderingClip, elapsed);
      if (gain && audio && audio.state !== "closed") gain.gain.setValueAtTime(playbackActive ? getTimelineAudioGain(renderingClip, video.currentTime, timelineTime, voices, audioAnalysis) * getTransitionBaseGain(clips, timelineTime) : 0, audio.currentTime);
      drawStyledFrame(context, video, renderingClip, width, height, video.currentTime, options.frame, elapsed);
      drawBoundary(timelineTime);
      drawOverlays(timelineTime);
      drawBranding(context, logo, options.branding, width, height, timelineTime);
      drawSubtitles(context, options.captions || [], options.subtitleStyle, timelineTime, width, height);
    }

    async function prepareClip(clip: TimelineClip) {
      throwIfAborted(signal);
      renderingClip = clip;
      const index = clips.indexOf(clip);
      const consumedOverlap = index > 0 ? effectiveTransitionDuration(clips[index - 1], clip) : 0;
      renderingElapsedStart = consumedOverlap;
      renderingSourceStart = sourceAtClipTime(clip, consumedOverlap);
      if (activeSource !== clip.assetId) {
        let objectUrl = objectUrls.get(clip.assetId);
        if (!objectUrl) {
          objectUrl = URL.createObjectURL(assets.get(clip.assetId)!.blob);
          objectUrls.set(clip.assetId, objectUrl);
        }
        const sourceUrl = objectUrl;
        await waitForMedia(video, () => video.readyState >= 2 && video.videoWidth > 0, ["loadeddata", "canplay"], signal, MEDIA_TIMEOUT_MS, "media-load-timeout", () => {
          video.src = sourceUrl;
          video.load();
        });
        activeSource = clip.assetId;
      }
      if (Number.isFinite(video.duration) && (clip.inPoint >= video.duration || clip.outPoint > video.duration + 0.1)) {
        throw new ExportVideoError("invalid-timeline", "A clip extends beyond the end of its source video.");
      }
      if (Math.abs(video.currentTime - renderingSourceStart) > 0.001 || video.seeking) {
        await waitForMedia(video, () => !video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - renderingSourceStart) < 0.08, ["seeked", "loadeddata", "canplay", "timeupdate"], signal, SEEK_TIMEOUT_MS, "media-seek-timeout", () => {
          video.currentTime = renderingSourceStart;
        });
      }
      await prepareOverlays(completed);
      await prepareTransition(index);
      video.playbackRate = playbackRateAtClipTime(clip, consumedOverlap);
      drawFrame();
    }

    await prepareClip(clips[0]);
    throwIfAborted(signal);
    videoStream = canvas.captureStream(FRAMES_PER_SECOND);
    const videoTrack = videoStream.getVideoTracks()[0];
    const audioTracks = destination.stream.getAudioTracks();
    if (!videoTrack || !audioTracks.length) {
      throw new ExportVideoError("export-failed", "The browser could not create the video and audio recording tracks.");
    }
    videoTrack.contentHint = "motion";
    recordingStream = new MediaStream([videoTrack, ...audioTracks]);
    const bitrates = {
      videoBitsPerSecond: options.videoBitsPerSecond ?? (width * height > 1920 * 1080 ? 12_000_000 : 6_000_000),
      audioBitsPerSecond: options.audioBitsPerSecond ?? 128_000,
    };
    if (format === "mp4") {
      let verifiedType: string | undefined;
      for (const candidate of EXPORT_MIME_TYPES.mp4) {
        if (!MediaRecorder.isTypeSupported(candidate)) continue;
        if (await probeRecorder(recordingStream, candidate, bitrates, signal, drawFrame)) { verifiedType = candidate; break; }
        throwIfAborted(signal);
      }
      if (!verifiedType) throw new ExportVideoError("unsupported-format", "This device advertises MP4 but has no working MP4 video/audio encoder. Choose WebM or a different browser.");
      mimeType = verifiedType;
    }
    const selectedMimeType = mimeType;
    if (!selectedMimeType) throw new ExportVideoError("unsupported-format", "A working encoder could not be selected for this format.");
    recorder = new MediaRecorder(recordingStream, { mimeType: selectedMimeType, ...bitrates });
    const activeRecorder = recorder;
    const chunks: Blob[] = [];
    const recorded = new Promise<Blob>((resolve, reject) => {
      activeRecorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size) chunks.push(event.data);
      };
      activeRecorder.onerror = () => {
        const error = new ExportVideoError("export-failed", "The browser ran out of resources or could not encode the export.");
        operation.abort(error);
        reject(error);
      };
      activeRecorder.onstop = () => {
        if (stopTimeout !== undefined) clearTimeout(stopTimeout);
        if (signal.aborted) reject(abortReason(signal));
        else if (!finalizing) {
          const error = new ExportVideoError("export-failed", "The video recorder stopped before the timeline was finished.");
          operation.abort(error);
          reject(error);
        } else if (!chunks.length) reject(new ExportVideoError("export-failed", "The browser returned an empty video export."));
        else {
          const resultType = activeRecorder.mimeType || selectedMimeType;
          if (!resultType.toLowerCase().startsWith(`video/${format}`)) {
            reject(new ExportVideoError("unsupported-format", "The browser returned a different container than requested. No mislabeled export was created."));
          } else resolve(new Blob(chunks, { type: resultType }));
        }
      };
    });
    // Errors may happen during media preparation before the final await below.
    void recorded.catch(() => undefined);

    options.onProgress?.(0);
    for (let index = 0; index < clips.length; index += 1) {
      const clip = clips[index];
      if (index > 0) await prepareClip(clip);
      throwIfAborted(signal);
      gain.gain.setValueAtTime(getTimelineAudioGain(clip, video.currentTime, completed, voices, audioAnalysis) * getTransitionBaseGain(clips, completed), audio.currentTime);
      freezeStartedAt = performance.now();
      playbackActive = true;
      // Chrome can defer the start event until its first live video/audio frame.
      // Start playback immediately instead of waiting for that event while paused.
      if (index === 0) activeRecorder.start(250);
      else activeRecorder.resume();

      await new Promise<void>((resolve, reject) => {
        let frame = 0;
        let settled = false;
        let lastMediaTime = video.currentTime;
        let lastAdvance = performance.now();
        function cleanup() {
          playbackActive = false;
          pauseOverlays();
          cancelAnimationFrame(frame);
          if (watchdog !== undefined) clearInterval(watchdog);
          video.removeEventListener("ended", onEnded);
          video.removeEventListener("error", onError);
          signal.removeEventListener("abort", onAbort);
          video.pause();
          if (gain && audio) gain.gain.setValueAtTime(0, audio.currentTime);
        }
        function finish(error?: Error) {
          if (settled) return;
          settled = true;
          cleanup();
          if (error) reject(error);
          else resolve();
        }
        function onAbort() { finish(abortReason(signal)); }
        function onError() { finish(new ExportVideoError("unsupported-media", "The browser could not play one of the source clips.")); }
        function onEnded() {
          if (clip.playback?.freeze) return;
          if (video.currentTime < clip.outPoint - 0.15) onError();
          else finish();
        }
        function checkProgress() {
          if (signal.aborted) { onAbort(); return; }
          if (video.currentTime > lastMediaTime + 0.001) {
            lastMediaTime = video.currentTime;
            lastAdvance = performance.now();
          }
          const elapsed = renderingElapsed();
          if (elapsed >= clipDuration(clip) - 0.005) { finish(); return; }
          if (!clip.playback?.freeze && performance.now() - lastAdvance > STALL_TIMEOUT_MS) {
            finish(new ExportVideoError("export-failed", "Video playback stalled during export. Try a shorter or smaller source video."));
            return;
          }
          try {
            options.onProgress?.(Math.min(0.999, (completed + Math.max(0, elapsed - renderingElapsedStart)) / duration));
          } catch (error) {
            finish(error instanceof Error ? error : new ExportVideoError("export-failed", "Export progress could not be updated."));
          }
        }
        function render() {
          if (settled) return;
          try { drawFrame(); checkProgress(); } catch (error) {
            finish(error instanceof Error ? error : new ExportVideoError("export-failed", "A video frame could not be rendered."));
          }
          if (!settled) frame = requestAnimationFrame(render);
        }
        video.addEventListener("ended", onEnded);
        video.addEventListener("error", onError);
        signal.addEventListener("abort", onAbort, { once: true });
        const watchdog = setInterval(checkProgress, 100);
        if (signal.aborted) { onAbort(); return; }
        frame = requestAnimationFrame(render);
        if (!clip.playback?.freeze) void video.play().catch(() => finish(new ExportVideoError("unsupported-media", "The source video could not start playing. Keep this tab visible and start the export again.")));
      });

      completed += clipDuration(clip) - renderingElapsedStart;
      if (index < clips.length - 1) {
        await waitForRecorder(activeRecorder, "pause", signal, () => activeRecorder.pause());
      }
    }

    throwIfAborted(signal);
    finalizing = true;
    // A final dataavailable event precedes stop and contains the remaining bytes.
    stopTimeout = setTimeout(() => operation.abort(new ExportVideoError("export-failed", "The browser did not finish the video file. Try exporting again.")), 10_000);
    let rejectFinalAbort: ((error: Error) => void) | undefined;
    const aborted = new Promise<never>((_, reject) => { rejectFinalAbort = reject; });
    const onFinalAbort = () => rejectFinalAbort?.(abortReason(signal));
    signal.addEventListener("abort", onFinalAbort, { once: true });
    try {
      activeRecorder.stop();
      const result = await Promise.race([recorded, aborted]);
      options.onProgress?.(1);
      return result;
    } finally {
      signal.removeEventListener("abort", onFinalAbort);
    }
  } catch (error) {
    if (signal.aborted) throw abortReason(signal);
    if (error instanceof ExportVideoError) throw error;
    throw new ExportVideoError("export-failed", "The video export could not be completed. Try a shorter video or a supported desktop browser.");
  } finally {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    options.signal?.removeEventListener("abort", relayAbort);
    signal.removeEventListener("abort", stopAfterAbort);
    if (stopTimeout !== undefined) clearTimeout(stopTimeout);
    video.pause();
    pauseOverlays();
    if (transitionRuntime) {
      transitionRuntime.media.pause(); transitionRuntime.source.disconnect(); transitionRuntime.gain.disconnect(); transitionRuntime.media.removeAttribute("src"); transitionRuntime.media.load(); transitionRuntime.media.remove();
    }
    overlayRuntimes.forEach(({ media, source, gain: overlayGain }) => {
      source.disconnect();
      overlayGain.disconnect();
      media.removeAttribute("src");
      media.load();
      media.remove();
    });
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onerror = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") {
        try { recorder.stop(); } catch { /* It may already have stopped on a codec error. */ }
      }
    }
    recordingStream?.getTracks().forEach((track) => track.stop());
    videoStream?.getTracks().forEach((track) => track.stop());
    destination?.stream.getTracks().forEach((track) => track.stop());
    audioSource?.disconnect();
    gain?.disconnect();
    if (audio && audio.state !== "closed") await audio.close().catch(() => undefined);
    video.removeAttribute("src");
    video.load();
    video.remove();
    objectUrls.forEach((url) => URL.revokeObjectURL(url));
  }
}
