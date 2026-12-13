import { clipDuration, clipTimeAtSource, sourceAtClipTime, timelineEntries, type OverlayClip, type TimelineClip } from "./model";

export type ResolvedClipAudio = {
  fadeIn: number;
  fadeOut: number;
  role: "original" | "music" | "voice";
  ducking: boolean;
};

export type AudioAnalysis = {
  duration: number;
  peaks: number[];
  rms: number[];
  rmsStep: number;
};

export type VoiceCue = { clip: TimelineClip; start: number; end: number };
export const DUCKED_MUSIC_GAIN = 0.22;

function finite(value: number | undefined, fallback: number, maximum: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(maximum, value)) : fallback;
}

export function resolveClipAudio(clip: Pick<TimelineClip, "audio">): ResolvedClipAudio {
  return {
    fadeIn: finite(clip.audio?.fadeIn, 0, 10),
    fadeOut: finite(clip.audio?.fadeOut, 0, 10),
    role: clip.audio?.role === "music" || clip.audio?.role === "voice" ? clip.audio.role : "original",
    ducking: clip.audio?.ducking === true,
  };
}

/** Clip-relative audio envelope, independent from visual fades. */
export function getClipAudioGain(clip: TimelineClip, sourceTime: number): number {
  const duration = clipDuration(clip);
  if (clip.playback?.freeze || !Number.isFinite(sourceTime) || !Number.isFinite(duration) || duration <= 0 || sourceTime < clip.inPoint || sourceTime >= clip.outPoint) return 0;
  const audio = resolveClipAudio(clip);
  const elapsed = clipTimeAtSource(clip, sourceTime);
  const fadeIn = Math.min(duration, audio.fadeIn);
  const fadeOut = Math.min(duration, audio.fadeOut);
  return finite(clip.volume, 0, 1) * Math.max(0, Math.min(1, fadeIn > 0 ? elapsed / fadeIn : 1, fadeOut > 0 ? (duration - elapsed) / fadeOut : 1));
}

/** The base timeline is sequential; layer start times are absolute. */
export function buildVoiceCues(clips: TimelineClip[], overlays: OverlayClip[] = []): VoiceCue[] {
  const voices: VoiceCue[] = [];
  for (const { clip, start, end } of timelineEntries(clips)) {
    if (!clip.playback?.freeze && resolveClipAudio(clip).role === "voice" && clip.volume > 0) voices.push({ clip, start, end });
  }
  for (const clip of overlays) {
    if (!clip.playback?.freeze && resolveClipAudio(clip).role === "voice" && clip.volume > 0) voices.push({ clip, start: clip.start, end: clip.start + clipDuration(clip) });
  }
  return voices;
}

/** Energy-based silence detection, not speech recognition. A short hold prevents pumping. */
export function voiceActivityAt(analysis: AudioAnalysis | null | undefined, sourceTime: number): number {
  if (!analysis) return 1; // Unsupported/very large files use their marked voice interval.
  if (!Number.isFinite(sourceTime) || sourceTime < 0 || sourceTime >= analysis.duration || !analysis.rms.length || !(analysis.rmsStep > 0)) return 0;
  const first = Math.max(0, Math.floor((sourceTime - 0.18) / analysis.rmsStep));
  const last = Math.min(analysis.rms.length - 1, Math.ceil((sourceTime + 0.04) / analysis.rmsStep));
  let energy = 0;
  for (let index = first; index <= last; index++) energy = Math.max(energy, analysis.rms[index]);
  return Math.max(0, Math.min(1, (energy - 0.006) / 0.014));
}

/** One gain calculation is shared by video preview, layers and recorded output. */
export function getTimelineAudioGain(clip: TimelineClip, sourceTime: number, timelineTime: number, voices: VoiceCue[], analysisFor?: (assetId: string) => AudioAnalysis | null | undefined): number {
  const gain = getClipAudioGain(clip, sourceTime);
  const audio = resolveClipAudio(clip);
  if (!gain || audio.role !== "music" || !audio.ducking || !Number.isFinite(timelineTime)) return gain;
  let activity = 0;
  for (const voice of voices) {
    if (voice.clip.id === clip.id || timelineTime < voice.start || timelineTime >= voice.end) continue;
    const voiceTime = sourceAtClipTime(voice.clip, timelineTime - voice.start);
    if (getClipAudioGain(voice.clip, voiceTime) <= 0.001) continue;
    activity = Math.max(activity, voiceActivityAt(analysisFor?.(voice.clip.assetId), voiceTime));
  }
  return gain * (1 - (1 - DUCKED_MUSIC_GAIN) * activity);
}

/** Bounded summaries keep decoded PCM out of project storage and undo history. */
export function summarizeAudio(channels: readonly Float32Array[], sampleRate: number, maxPeaks = 512): AudioAnalysis {
  const length = channels[0]?.length || 0;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || !length) return { duration: 0, peaks: [], rms: [], rmsStep: 0.05 };
  const peakCount = Math.min(length, Math.max(1, Math.min(2048, Math.floor(maxPeaks) || 512)));
  const rmsFrames = Math.max(1, Math.round(sampleRate * 0.05));
  const rmsCount = Math.ceil(length / rmsFrames);
  const peaks = Array<number>(peakCount).fill(0);
  const rms = Array<number>(rmsCount).fill(0);
  const count = Math.min(2, channels.length);
  // Sample at most 8 kHz per channel: waveforms need an envelope, not retained PCM.
  const stride = Math.max(1, Math.floor(sampleRate / 8000));
  const samples = Array<number>(rmsCount).fill(0);
  for (let index = 0; index < length; index += stride) {
    let peak = 0;
    let power = 0;
    for (let channel = 0; channel < count; channel++) {
      const value = channels[channel][index] || 0;
      peak = Math.max(peak, Math.abs(value)); power += value * value;
    }
    const bucket = Math.min(peakCount - 1, Math.floor(index / length * peakCount));
    peaks[bucket] = Math.max(peaks[bucket], Math.min(1, peak));
    const energyBucket = Math.floor(index / rmsFrames);
    rms[energyBucket] += power / Math.max(1, count); samples[energyBucket]++;
  }
  for (let index = 0; index < rmsCount; index++) rms[index] = Math.sqrt(rms[index] / Math.max(1, samples[index]));
  return { duration: length / sampleRate, peaks, rms, rmsStep: rmsFrames / sampleRate };
}
