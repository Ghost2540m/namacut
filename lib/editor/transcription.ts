import type { MediaAsset, SubtitleCue } from "./model";

export const TRANSCRIPTION_SAMPLE_RATE = 16000;
export const MAX_TRANSCRIPTION_SECONDS = 120;
export const MAX_TRANSCRIPTION_SOURCE_BYTES = 96 * 1024 * 1024;
export const MAX_TRANSCRIPTION_SOURCE_SECONDS = 20 * 60;
export type TranscriptionLanguage = "fa" | "en";
export type WhisperChunk = { text: string; timestamp: [number, number | null] };
export type TranscriptionErrorCode = "invalid-range" | "source-too-large" | "audio-unavailable" | "silent-audio" | "invalid-result" | "model-unavailable" | "worker-unavailable" | "timed-out";

export class TranscriptionError extends Error {
  readonly code: TranscriptionErrorCode;
  constructor(code: TranscriptionErrorCode) { super(code); this.name = "TranscriptionError"; this.code = code; }
}

export function validTranscriptionRange(from: number, to: number, duration: number) {
  return [from, to, duration].every(Number.isFinite) && from >= 0 && to > from && to <= duration + .001 && to - from <= MAX_TRANSCRIPTION_SECONDS + .001;
}

/** Silence rejection is only an energy gate, never a claim to recognize speech. */
export function hasAudioEnergy(samples: Float32Array) {
  if (!(samples instanceof Float32Array) || !samples.length) return false;
  let squares = 0, peak = 0;
  for (const value of samples) {
    if (!Number.isFinite(value)) return false;
    squares += value * value; peak = Math.max(peak, Math.abs(value));
  }
  return peak >= .003 && Math.sqrt(squares / samples.length) >= .0005;
}

/** Model timestamps are relative to the extracted range, not the source file. */
export function transcriptToCues(value: unknown, offset: number, duration: number, id = () => crypto.randomUUID()): SubtitleCue[] {
  if (!Array.isArray(value) || value.length > 2000 || !Number.isFinite(offset) || offset < 0 || !Number.isFinite(duration) || duration <= 0 || offset + duration > 86400) throw new TranscriptionError("invalid-result");
  const cues: SubtitleCue[] = [];
  for (let index = 0; index < value.length; index++) {
    const chunk = value[index] as Partial<WhisperChunk> | null;
    if (!chunk || typeof chunk.text !== "string" || !Array.isArray(chunk.timestamp) || chunk.timestamp.length !== 2 || !Number.isFinite(chunk.timestamp[0]) || chunk.timestamp[1] !== null && !Number.isFinite(chunk.timestamp[1])) throw new TranscriptionError("invalid-result");
    const text = chunk.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
    if (text.length > 1000) throw new TranscriptionError("invalid-result");
    if (!text) continue;
    const start = Math.max(0, Math.min(duration, Number(chunk.timestamp[0])));
    const next = value[index + 1] as Partial<WhisperChunk> | undefined;
    const endValue = chunk.timestamp[1] ?? (Number.isFinite(next?.timestamp?.[0]) ? next!.timestamp![0] : duration);
    const end = Math.max(0, Math.min(duration, Number(endValue)));
    if (end <= start) continue;
    cues.push({ id: id(), start: Math.round((offset + start) * 1000) / 1000, end: Math.round((offset + end) * 1000) / 1000, text });
  }
  return cues.filter((cue) => cue.end > cue.start).sort((a, b) => a.start - b.start || a.end - b.end);
}

function aborted(signal?: AbortSignal) { if (signal?.aborted) throw signal.reason ?? new DOMException("Cancelled", "AbortError"); }

/** Decode only on request. A 16 kHz context bounds retained PCM; no audio is uploaded. */
export async function extractTranscriptionAudio(asset: MediaAsset, from: number, to: number, signal?: AbortSignal): Promise<Float32Array> {
  if (!validTranscriptionRange(from, to, asset.duration)) throw new TranscriptionError("invalid-range");
  if (asset.blob.size > MAX_TRANSCRIPTION_SOURCE_BYTES || asset.duration > MAX_TRANSCRIPTION_SOURCE_SECONDS) throw new TranscriptionError("source-too-large");
  aborted(signal);
  if (typeof AudioContext === "undefined") throw new TranscriptionError("audio-unavailable");
  let context: AudioContext | undefined;
  try {
    const bytes = await asset.blob.arrayBuffer();
    aborted(signal);
    context = new AudioContext({ sampleRate: TRANSCRIPTION_SAMPLE_RATE });
    const decoding = context.decodeAudioData(bytes);
    const decoded = await new Promise<AudioBuffer>((resolve, reject) => {
      const cancel = () => { signal?.removeEventListener("abort", cancel); reject(signal?.reason ?? new DOMException("Cancelled", "AbortError")); };
      signal?.addEventListener("abort", cancel, { once: true });
      decoding.then((buffer) => { signal?.removeEventListener("abort", cancel); resolve(buffer); }, (error) => { signal?.removeEventListener("abort", cancel); reject(error); });
      if (signal?.aborted) cancel();
    });
    aborted(signal);
    const start = Math.floor(from * decoded.sampleRate), end = Math.min(decoded.length, Math.ceil(to * decoded.sampleRate));
    if (end <= start || end - start < (to - from) * decoded.sampleRate * .98) throw new TranscriptionError("audio-unavailable");
    const channels = Math.min(2, decoded.numberOfChannels);
    const mono = new Float32Array(end - start);
    for (let channel = 0; channel < channels; channel++) {
      const samples = decoded.getChannelData(channel);
      for (let index = 0; index < mono.length; index++) mono[index] += samples[start + index] / channels;
    }
    if (!hasAudioEnergy(mono)) throw new TranscriptionError("silent-audio");
    if (decoded.sampleRate !== TRANSCRIPTION_SAMPLE_RATE) throw new TranscriptionError("audio-unavailable");
    return mono;
  } catch (error) {
    aborted(signal);
    if (error instanceof TranscriptionError) throw error;
    throw new TranscriptionError("audio-unavailable");
  } finally { if (context && context.state !== "closed") await context.close().catch(() => {}); }
}
