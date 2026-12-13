import { env, pipeline } from "@huggingface/transformers";

// Transformers supplies a CDN path pinned to its own matching runtime version.
// Keep that path: there are no self-hosted runtime files in this application.
// One thread works without cross-origin isolation and never blocks the UI thread.
env.allowLocalModels = false;
env.useBrowserCache = true;
const wasm = env.backends.onnx.wasm!;
wasm.numThreads = 1;
wasm.proxy = false;

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<{ audio: Float32Array; language: "fa" | "en"; sampleRate: number }>) => void) | null;
  postMessage: (value: unknown) => void;
};

let running = false;
scope.onmessage = async (event) => {
  if (running) return;
  const { audio, language, sampleRate } = event.data;
  if (!(audio instanceof Float32Array) || !audio.length || audio.length > 16000 * 120 + 1 || sampleRate !== 16000 || !["fa", "en"].includes(language)) { scope.postMessage({ status: "error" }); return; }
  running = true;
  let recognizer: Awaited<ReturnType<typeof createRecognizer>> | undefined;
  try {
    scope.postMessage({ status: "loading" });
    recognizer = await createRecognizer();
    scope.postMessage({ status: "transcribing" });
    const output = await recognizer(audio, { language: language === "fa" ? "persian" : "english", task: "transcribe", return_timestamps: true, chunk_length_s: 30, stride_length_s: 5, temperature: 0, do_sample: false, max_new_tokens: 448 });
    const result = (Array.isArray(output) ? output[0] : output) as { chunks?: unknown };
    if (!Array.isArray(result.chunks)) throw new Error("Missing timestamped chunks");
    scope.postMessage({ status: "complete", chunks: result.chunks });
  } catch { scope.postMessage({ status: "error" }); }
  finally { await recognizer?.dispose().catch(() => {}); }
};

function createRecognizer() {
  return pipeline("automatic-speech-recognition", "onnx-community/whisper-tiny", {
    dtype: "q8", device: "wasm",
    progress_callback: (value: unknown) => {
      const progress = value as { status?: string; file?: string; progress?: number };
      scope.postMessage({ status: "loading", file: progress.file, ...(Number.isFinite(progress.progress) ? { progress: progress.progress! / 100 } : {}) });
    },
  });
}
