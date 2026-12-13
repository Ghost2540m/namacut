import { TranscriptionError, TRANSCRIPTION_SAMPLE_RATE, type TranscriptionLanguage, type WhisperChunk } from "./transcription";

export type TranscriptionProgress = { stage: "loading" | "transcribing"; progress?: number; file?: string };
type Options = { signal?: AbortSignal; onProgress?: (value: TranscriptionProgress) => void };

/** A worker lives for one request; termination cancels inference and model fetches. */
export function transcribeAudio(samples: Float32Array, language: TranscriptionLanguage, { signal, onProgress }: Options = {}): Promise<WhisperChunk[]> {
  if (typeof Worker === "undefined") return Promise.reject(new TranscriptionError("worker-unavailable"));
  if (signal?.aborted) return Promise.reject(signal.reason ?? new DOMException("Cancelled", "AbortError"));
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try { worker = new Worker(new URL("./transcription.worker.ts", import.meta.url), { type: "module", name: "namacut-local-subtitles" }); }
    catch { reject(new TranscriptionError("worker-unavailable")); return; }
    const timeout = setTimeout(() => finish(undefined, new TranscriptionError("timed-out")), 15 * 60 * 1000);
    let settled = false;
    function finish(chunks?: WhisperChunk[], error?: unknown) {
      if (settled) return;
      settled = true; clearTimeout(timeout); signal?.removeEventListener("abort", cancel);
      worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null; worker.terminate();
      if (error) reject(error); else resolve(chunks || []);
    }
    function cancel() { finish(undefined, signal?.reason ?? new DOMException("Cancelled", "AbortError")); }
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data as { status?: string; progress?: number; file?: string; chunks?: WhisperChunk[] } | null;
      if (!data || typeof data !== "object") return;
      if (data.status === "loading") onProgress?.({ stage: "loading", ...(Number.isFinite(data.progress) ? { progress: Math.max(0, Math.min(1, data.progress!)) } : {}), file: typeof data.file === "string" ? data.file : undefined });
      else if (data.status === "transcribing") onProgress?.({ stage: "transcribing" });
      else if (data.status === "complete") finish(data.chunks);
      else if (data.status === "error") finish(undefined, new TranscriptionError("model-unavailable"));
    };
    worker.onerror = () => finish(undefined, new TranscriptionError("model-unavailable"));
    worker.onmessageerror = () => finish(undefined, new TranscriptionError("invalid-result"));
    if (signal?.aborted) { cancel(); return; }
    try { worker.postMessage({ audio: samples, language, sampleRate: TRANSCRIPTION_SAMPLE_RATE }, [samples.buffer]); }
    catch { finish(undefined, new TranscriptionError("worker-unavailable")); }
  });
}
