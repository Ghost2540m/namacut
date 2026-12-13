import type { EditorProject, MediaAsset, OverlayClip } from "./model";

export const MAX_VOICE_SECONDS = 300;
export const MAX_VOICE_TAKES = 8;
export const MAX_VOICE_TAKE_BYTES = 32 * 1024 * 1024;
export const MAX_PENDING_VOICE_BYTES = 64 * 1024 * 1024;
const PROJECT_BYTES = 500 * 1024 * 1024;

export type RecordingErrorCode = "unsupported" | "insecure" | "permission" | "missing-device" | "busy-device" | "device-lost" | "too-large" | "empty" | "failed";

export function recordingErrorCode(reason: unknown): RecordingErrorCode {
  const name = reason && typeof reason === "object" && "name" in reason ? String(reason.name) : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") return "permission";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return "missing-device";
  if (name === "NotReadableError" || name === "TrackStartError") return "busy-device";
  if (name === "SecurityError") return "insecure";
  if (reason instanceof Error && ["unsupported", "device-lost", "too-large", "empty"].includes(reason.message)) return reason.message as RecordingErrorCode;
  return "failed";
}

export function selectAudioRecordingMime(supported: (mime: string) => boolean): string | undefined {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find(supported);
}

/** Wall clock minus all completed/current pauses, in seconds. */
export function recordingElapsed(start: number, pausedMilliseconds: number, pauseStart: number | null, now: number): number {
  if (![start, pausedMilliseconds, now].every(Number.isFinite) || pauseStart !== null && !Number.isFinite(pauseStart)) return 0;
  return Math.max(0, ((pauseStart ?? now) - start - pausedMilliseconds) / 1000);
}

export function canAddVoiceTake(project: Pick<EditorProject, "assets" | "overlays">, asset: MediaAsset): "invalid-take" | "project-full" | "layer-limit" | null {
  if (!(asset.blob instanceof Blob) || !asset.blob.size || asset.blob.size > MAX_VOICE_TAKE_BYTES || !Number.isFinite(asset.duration) || asset.duration < .1 || asset.duration > MAX_VOICE_SECONDS + 1 || asset.kind !== "audio") return "invalid-take";
  if ((project.overlays?.length || 0) >= 12) return "layer-limit";
  if (project.assets.reduce((bytes, item) => bytes + item.blob.size, 0) + asset.blob.size > PROJECT_BYTES) return "project-full";
  return null;
}

export function voiceLayer(asset: MediaAsset, start: number, name = asset.name): OverlayClip {
  if (asset.kind !== "audio" || !Number.isFinite(asset.duration) || asset.duration < .1 || !Number.isFinite(start) || start < 0 || start > 86400) throw new Error("invalid-take");
  return { id: crypto.randomUUID(), assetId: asset.id, name: name.slice(0, 100), start, inPoint: 0, outPoint: asset.duration, volume: 1, audio: { role: "voice" } };
}

export type VoiceCapture = {
  result: Promise<{ blob: Blob; elapsed: number }>;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  cancel: () => void;
};

/** The capture owns its stream and always releases tracks when settled. */
export function captureVoice(stream: MediaStream, onTick: (seconds: number) => void): VoiceCapture {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function" || !stream.getAudioTracks().length) {
    stream.getTracks().forEach((track) => track.stop()); throw new Error("unsupported");
  }
  const mime = selectAudioRecordingMime((type) => MediaRecorder.isTypeSupported(type));
  if (!mime) { stream.getTracks().forEach((track) => track.stop()); throw new Error("unsupported"); }
  let recorder: MediaRecorder;
  try { recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 128000 }); }
  catch (error) { stream.getTracks().forEach((track) => track.stop()); throw error; }
  const chunks: Blob[] = [];
  const start = performance.now();
  let pausedMilliseconds = 0, pauseStart: number | null = null, bytes = 0;
  let failure: Error | null = null, settled = false, stopping = false;
  let tracksStopped = false;
  let stopTimeout: ReturnType<typeof setTimeout> | undefined;
  let resolveResult: (value: { blob: Blob; elapsed: number }) => void;
  let rejectResult: (error: Error) => void;
  const result = new Promise<{ blob: Blob; elapsed: number }>((resolve, reject) => { resolveResult = resolve; rejectResult = reject; });
  const elapsed = () => recordingElapsed(start, pausedMilliseconds, pauseStart, performance.now());
  const deviceLost = () => { if (!stopping && !settled) { failure = new Error("device-lost"); stop(); } };
  function cleanup() {
    clearInterval(timer); clearTimeout(stopTimeout);
    recorder.ondataavailable = null; recorder.onstop = null; recorder.onerror = null;
    stopTracks();
  }
  function stopTracks() {
    if (tracksStopped) return;
    tracksStopped = true;
    stream.getTracks().forEach((track) => { track.removeEventListener("ended", deviceLost); track.stop(); });
  }
  function finish() {
    if (settled) return;
    settled = true;
    const duration = Math.min(MAX_VOICE_SECONDS, elapsed());
    const blob = new Blob(chunks, { type: recorder.mimeType || mime });
    cleanup(); chunks.length = 0;
    if (failure) rejectResult(failure);
    else if (!blob.size || duration < .1) rejectResult(new Error("empty"));
    else resolveResult({ blob, elapsed: duration });
  }
  function stop() {
    if (settled || stopping) return;
    stopping = true;
    if (pauseStart === null) pauseStart = performance.now();
    try { if (recorder.state !== "inactive") recorder.stop(); else finish(); }
    catch (error) { failure = error instanceof Error ? error : new Error("failed"); finish(); }
    stopTracks();
    if (!settled) stopTimeout = setTimeout(() => { failure = new Error("failed"); finish(); }, 5000);
  }
  recorder.ondataavailable = (event) => {
    if (settled || !event.data.size) return;
    bytes += event.data.size;
    if (bytes > MAX_VOICE_TAKE_BYTES) { failure = new Error("too-large"); stop(); return; }
    chunks.push(event.data);
  };
  recorder.onerror = () => { failure = new Error("failed"); stop(); };
  recorder.onstop = finish;
  stream.getAudioTracks().forEach((track) => track.addEventListener("ended", deviceLost));
  const timer = setInterval(() => { const seconds = elapsed(); onTick(Math.min(MAX_VOICE_SECONDS, seconds)); if (seconds >= MAX_VOICE_SECONDS) stop(); }, 100);
  try { recorder.start(200); }
  catch (error) { failure = error instanceof Error ? error : new Error("failed"); finish(); }
  return {
    result,
    pause() { if (!settled && !stopping && recorder.state === "recording") { pauseStart = performance.now(); recorder.pause(); } },
    resume() { if (!settled && !stopping && recorder.state === "paused") { if (pauseStart !== null) pausedMilliseconds += performance.now() - pauseStart; pauseStart = null; recorder.resume(); } },
    stop,
    cancel() { if (settled) return; failure = new DOMException("Recording cancelled", "AbortError"); stop(); },
  };
}
