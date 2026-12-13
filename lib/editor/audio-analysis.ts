import type { EditorProject, MediaAsset, OverlayClip, TimelineClip } from "./model";
import { buildVoiceCues, getTimelineAudioGain, resolveClipAudio, summarizeAudio, type AudioAnalysis } from "./audio";

const cache = new WeakMap<Blob, AudioAnalysis | null>();
const pending = new WeakMap<Blob, Promise<AudioAnalysis | null>>();
let queue: Promise<unknown> = Promise.resolve();
const MAX_ANALYSIS_BYTES = 64 * 1024 * 1024;
const MAX_ANALYSIS_SECONDS = 15 * 60;

export function getCachedAudioAnalysis(asset: MediaAsset): AudioAnalysis | null | undefined {
  return cache.get(asset.blob);
}

/** Only compact peaks/RMS are cached; decoded buffers and contexts are released. */
export function analyzeAudio(asset: MediaAsset): Promise<AudioAnalysis | null> {
  if (cache.has(asset.blob)) return Promise.resolve(cache.get(asset.blob) ?? null);
  const current = pending.get(asset.blob);
  if (current) return current;
  const job = queue.then(async () => {
    let context: AudioContext | undefined;
    let analysis: AudioAnalysis | null = null;
    try {
      if (typeof AudioContext === "undefined" || asset.blob.size > MAX_ANALYSIS_BYTES || asset.duration > MAX_ANALYSIS_SECONDS) return null;
      // A low analysis sample rate also bounds decoded audio memory.
      context = new AudioContext({ sampleRate: 8000 });
      const decoded = await context.decodeAudioData(await asset.blob.arrayBuffer());
      const channels = Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, index) => decoded.getChannelData(index));
      analysis = summarizeAudio(channels, decoded.sampleRate);
      return analysis;
    } catch { return null; }
    finally {
      if (context && context.state !== "closed") await context.close().catch(() => undefined);
      cache.set(asset.blob, analysis); pending.delete(asset.blob);
    }
  });
  pending.set(asset.blob, job);
  queue = job.catch(() => undefined);
  return job;
}

/** Warm only voice assets needed by automatic ducking; ordinary exports do no extra decoding. */
export async function prepareVoiceAnalysis(assets: MediaAsset[], clips: TimelineClip[], overlays: OverlayClip[] = [], signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Audio analysis cancelled.", "AbortError");
  if (![...clips, ...overlays].some((clip) => resolveClipAudio(clip).role === "music" && clip.audio?.ducking)) return;
  const ids = new Set(buildVoiceCues(clips, overlays).map((voice) => voice.clip.assetId));
  const work = Promise.all(assets.filter((asset) => ids.has(asset.id)).map(analyzeAudio));
  if (!signal) { await work; return; }
  await new Promise<void>((resolve, reject) => {
    const abort = () => { cleanup(); reject(signal.reason ?? new DOMException("Audio analysis cancelled.", "AbortError")); };
    const cleanup = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) { abort(); return; }
    work.then(() => { cleanup(); resolve(); }, (error) => { cleanup(); reject(error); });
  });
}

/** Call on each preview tick so fades and marked voice silence track the playhead. */
export function getPreviewClipGain(project: Pick<EditorProject, "assets" | "clips" | "overlays">, clip: TimelineClip, sourceTime: number, timelineTime: number): number {
  return getTimelineAudioGain(clip, sourceTime, timelineTime, buildVoiceCues(project.clips, project.overlays), (assetId) => {
    const asset = project.assets.find((item) => item.id === assetId);
    return asset ? getCachedAudioAnalysis(asset) : null;
  });
}
