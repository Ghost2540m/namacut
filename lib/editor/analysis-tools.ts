import { clipDuration, clipTimeAtSource, sourceAtClipTime, type MediaAsset, type SubtitleCue, type TimelineClip } from "./model";
import { getCachedAudioAnalysis } from "./audio-analysis";
import type { TimeRange } from "./ripple-edit";

export const MAX_TOOL_AUDIO_BYTES = 64 * 1024 * 1024;
export const MAX_TOOL_AUDIO_SECONDS = 15 * 60;
export const MAX_BEAT_MARKERS = 2000;
export type AudioEnvelope = { duration: number; step: number; energy: number[] };
export type SilenceOptions = { thresholdDb: number; minimumDuration: number; padding: number };
export type BeatCandidate = { time: number; strength: number };
export class AudioToolError extends Error {
  constructor(readonly code: "source-too-large" | "audio-unavailable" | "invalid-settings") { super(code); this.name = "AudioToolError"; }
}
const cache = new WeakMap<Blob, AudioEnvelope>();
const abortError = (signal?: AbortSignal) => signal?.reason ?? new DOMException("Cancelled", "AbortError");
function checkAbort(signal?: AbortSignal) { if (signal?.aborted) throw abortError(signal); }

const FILLER_WORDS = new Set(["uh", "um", "umm", "erm", "er", "hmm", "hm", "امم", "اممم"]);

function normalizeFillerWord(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[\u200c\u200d\u0640]/gu, "").replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, "").trim();
}

function isFillerWord(value: string) {
  const word = normalizeFillerWord(value);
  // Keep the optional Persian diacritic here so ordinary «ام» is never treated as hesitation.
  return /^اِم{1,3}$/u.test(word) || FILLER_WORDS.has(word.replace(/[\u064b-\u065f\u0670]/gu, ""));
}

/** Suggest only explicit filler interjections: an isolated caption or time-aligned words. */
export function suggestFillerRanges(cues: readonly SubtitleCue[], duration: number, padding = 0.04): TimeRange[] {
  if (!Number.isFinite(duration) || duration < 0 || !Number.isFinite(padding) || padding < 0 || padding > 0.5) throw new AudioToolError("invalid-settings");
  const ranges: TimeRange[] = [];
  for (const cue of cues) {
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= cue.start || typeof cue.text !== "string") continue;
    const from = Math.max(0, cue.start), to = Math.min(duration, cue.end);
    if (to <= from) continue;
    if (cue.words?.length) {
      for (const word of cue.words) {
        if (!isFillerWord(word.text) || !Number.isFinite(word.start) || !Number.isFinite(word.end) || word.end <= word.start) continue;
        ranges.push({ start: Math.max(from, word.start - padding), end: Math.min(to, word.end + padding) });
      }
    } else {
      const tokens = cue.text.split(/\s+/u).filter(Boolean);
      if (tokens.length && tokens.every(isFillerWord)) ranges.push({ start: from, end: to });
    }
  }
  return ranges.filter((range) => range.end > range.start).sort((a, b) => a.start - b.start || a.end - b.end);
}

function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", cancel); };
    const cancel = () => { cleanup(); reject(abortError(signal)); };
    const timer = setTimeout(() => { cleanup(); reject(new AudioToolError("audio-unavailable")); }, 45000);
    signal?.addEventListener("abort", cancel, { once: true });
    work.then((value) => { cleanup(); resolve(value); }, (error) => { cleanup(); reject(error); });
    if (signal?.aborted) cancel();
  });
}

/** Channel power is averaged, not samples, so opposite-phase stereo stays audible. */
export function summarizeToolAudio(channels: readonly Float32Array[], sampleRate: number): AudioEnvelope {
  const length = channels[0]?.length || 0;
  if (!length || !Number.isFinite(sampleRate) || sampleRate <= 0 || length / sampleRate > MAX_TOOL_AUDIO_SECONDS + .1 || channels.some((channel) => channel.length !== length)) throw new AudioToolError("audio-unavailable");
  const frames = Math.max(1, Math.round(sampleRate * .02)), energy: number[] = [];
  const count = Math.min(2, channels.length);
  for (let offset = 0; offset < length; offset += frames) {
    const end = Math.min(length, offset + frames);
    let power = 0;
    for (let index = offset; index < end; index++) for (let channel = 0; channel < count; channel++) {
      const value = channels[channel][index];
      if (!Number.isFinite(value)) throw new AudioToolError("audio-unavailable");
      power += value * value;
    }
    energy.push(Math.sqrt(power / ((end - offset) * count)));
  }
  return { duration: length / sampleRate, step: frames / sampleRate, energy };
}

/** Explicit-request decode; caches contain only bounded energy summaries. */
export async function analyzeToolAudio(asset: MediaAsset, signal?: AbortSignal): Promise<AudioEnvelope> {
  checkAbort(signal);
  if (asset.blob.size > MAX_TOOL_AUDIO_BYTES || asset.duration > MAX_TOOL_AUDIO_SECONDS) throw new AudioToolError("source-too-large");
  if (!Number.isFinite(asset.duration) || asset.duration <= 0 || !asset.blob.size) throw new AudioToolError("audio-unavailable");
  const existing = cache.get(asset.blob);
  if (existing) return existing;
  const decodedSummary = getCachedAudioAnalysis(asset);
  if (decodedSummary?.rms.length && decodedSummary.duration <= MAX_TOOL_AUDIO_SECONDS) {
    const value = { duration: decodedSummary.duration, step: decodedSummary.rmsStep, energy: decodedSummary.rms };
    cache.set(asset.blob, value); return value;
  }
  if (typeof AudioContext === "undefined") throw new AudioToolError("audio-unavailable");
  let context: AudioContext | undefined;
  try {
    const bytes = await abortable(asset.blob.arrayBuffer(), signal); checkAbort(signal);
    context = new AudioContext({ sampleRate: 8000 });
    const decoded = await abortable(context.decodeAudioData(bytes), signal); checkAbort(signal);
    if (decoded.duration > MAX_TOOL_AUDIO_SECONDS + .1 || Math.abs(decoded.duration - asset.duration) > Math.max(.3, asset.duration * .02)) throw new AudioToolError("audio-unavailable");
    const envelope = summarizeToolAudio(Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, index) => decoded.getChannelData(index)), decoded.sampleRate);
    checkAbort(signal); cache.set(asset.blob, envelope); return envelope;
  } catch (error) {
    checkAbort(signal);
    if (error instanceof AudioToolError) throw error;
    throw new AudioToolError("audio-unavailable");
  } finally { if (context && context.state !== "closed") await context.close().catch(() => {}); }
}

function validEnvelope(value: AudioEnvelope) {
  return value && Number.isFinite(value.duration) && value.duration > 0 && value.duration <= MAX_TOOL_AUDIO_SECONDS + .1 && Number.isFinite(value.step) && value.step > 0 && value.step <= 1 && value.energy.length > 0 && value.energy.length <= 900_001 && Math.abs(value.energy.length * value.step - value.duration) <= value.step + 1e-6 && value.energy.every((energy) => Number.isFinite(energy) && energy >= 0);
}

export function findSilences(envelope: AudioEnvelope, options: SilenceOptions): TimeRange[] {
  if (!validEnvelope(envelope) || !Number.isFinite(options.thresholdDb) || options.thresholdDb < -80 || options.thresholdDb > -10 || !Number.isFinite(options.minimumDuration) || options.minimumDuration < .1 || options.minimumDuration > 10 || !Number.isFinite(options.padding) || options.padding < 0 || options.padding > 1) throw new AudioToolError("invalid-settings");
  const threshold = Math.pow(10, options.thresholdDb / 20), ranges: TimeRange[] = [];
  let from = -1;
  for (let index = 0; index <= envelope.energy.length; index++) {
    if (index < envelope.energy.length && envelope.energy[index] <= threshold) { if (from < 0) from = index; continue; }
    if (from >= 0) {
      const start = from * envelope.step, end = Math.min(envelope.duration, index * envelope.step);
      if (end - start >= options.minimumDuration - 1e-6 && end - start - options.padding * 2 >= .1 - 1e-6) ranges.push({ start: start + options.padding, end: end - options.padding });
      from = -1;
    }
  }
  return ranges;
}

/** Positive energy flux finds actual onsets; a steady tone/silence has no beats. */
export function detectBeatCandidates(envelope: AudioEnvelope, sensitivity = 1.6): BeatCandidate[] {
  if (!validEnvelope(envelope) || !Number.isFinite(sensitivity) || sensitivity < 1 || sensitivity > 4) throw new AudioToolError("invalid-settings");
  const flux = envelope.energy.map((energy, index) => Math.max(0, energy - (envelope.energy[index - 1] || 0)));
  const prefix = [0]; for (const value of flux) prefix.push(prefix[prefix.length - 1] + value);
  const radius = Math.max(1, Math.round(.5 / envelope.step)), candidates: BeatCandidate[] = [];
  for (let index = 1; index < flux.length - 1; index++) {
    const from = Math.max(0, index - radius), to = Math.min(flux.length, index + radius + 1);
    const average = (prefix[to] - prefix[from]) / (to - from);
    const strength = flux[index], time = index * envelope.step;
    if (envelope.energy[index] < .008 || strength < Math.max(.003, average * sensitivity) || strength < flux[index - 1] || strength <= flux[index + 1]) continue;
    const previous = candidates[candidates.length - 1];
    if (previous && time - previous.time < .2) { if (strength > previous.strength) candidates[candidates.length - 1] = { time, strength }; }
    else candidates.push({ time, strength });
  }
  return candidates.slice(0, MAX_BEAT_MARKERS);
}

export function sourceRangesToTimeline(clip: TimelineClip, timelineStart: number, ranges: readonly TimeRange[]): TimeRange[] {
  const duration = clipDuration(clip), sourceStart = sourceAtClipTime(clip, 0), sourceEnd = sourceAtClipTime(clip, duration);
  if (Math.abs(sourceEnd - sourceStart) < 1e-7) return []; // A deliberate freeze has no progressing speech to trim.
  return ranges.flatMap((range) => {
    const from = Math.max(sourceStart, range.start), to = Math.min(sourceEnd, range.end);
    if (to <= from) return [];
    const start = timelineStart + clipTimeAtSource(clip, from), end = timelineStart + clipTimeAtSource(clip, to);
    return end > start ? [{ start, end }] : [];
  });
}

export function sourceBeatsToTimeline(clip: TimelineClip, timelineStart: number, beats: readonly BeatCandidate[], totalDuration: number): number[] {
  const duration = clipDuration(clip), from = sourceAtClipTime(clip, 0), to = sourceAtClipTime(clip, duration);
  if (to <= from + 1e-7) return [];
  return beats.filter((beat) => beat.time >= from && beat.time < to).map((beat) => timelineStart + clipTimeAtSource(clip, beat.time)).filter((time) => time >= 0 && time < totalDuration).map((time) => Math.round(time * 1000) / 1000);
}

/** This grid is explicitly manual; no tempo is inferred from the recording. */
export function manualBeatGrid(duration: number, bpm: number, offset: number): number[] {
  if (![duration, bpm, offset].every(Number.isFinite) || duration <= 0 || duration > 86400 || bpm < 30 || bpm > 300 || offset < 0 || offset >= duration) throw new AudioToolError("invalid-settings");
  const count = Math.ceil((duration - offset) / (60 / bpm));
  if (count > MAX_BEAT_MARKERS) throw new AudioToolError("invalid-settings");
  return Array.from({ length: count }, (_, index) => Math.round((offset + index * 60 / bpm) * 1000) / 1000).filter((time) => time < duration);
}
