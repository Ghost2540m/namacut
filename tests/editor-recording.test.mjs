import test from "node:test";
import assert from "node:assert/strict";
import { selectAudioRecordingMime, recordingElapsed, canAddVoiceTake, voiceLayer, recordingErrorCode, captureVoice, MAX_VOICE_TAKES, MAX_VOICE_SECONDS } from "../lib/editor/recording.ts";

const asset = { id: "voice", name: "Narration", kind: "audio", type: "audio/webm", blob: new Blob(["real-audio"]), duration: 2, width: 0, height: 0 };
test("recording chooses an audio container actually supported by the browser", () => {
  assert.equal(selectAudioRecordingMime((type) => type === "audio/mp4"), "audio/mp4");
  assert.equal(selectAudioRecordingMime((type) => type.startsWith("audio/webm")), "audio/webm;codecs=opus");
  assert.equal(selectAudioRecordingMime(() => false), undefined);
});
test("recording elapsed excludes completed and current pauses", () => {
  assert.equal(recordingElapsed(1000, 1000, null, 4500), 2.5);
  assert.equal(recordingElapsed(1000, 1000, 3500, 9000), 1.5);
  assert.equal(recordingElapsed(1000, 5000, null, 1100), 0);
  assert.equal(recordingElapsed(NaN, 0, null, 1000), 0);
});
test("take insertion validates independent project byte and layer limits", () => {
  assert.equal(canAddVoiceTake({ assets: [], overlays: [] }, asset), null);
  assert.equal(canAddVoiceTake({ assets: [], overlays: Array(12).fill({}) }, asset), "layer-limit");
  assert.equal(canAddVoiceTake({ assets: [{ blob: { size: 500 * 1024 * 1024 } }] }, asset), "project-full");
  for (const patch of [{ duration: 0 }, { duration: Infinity }, { kind: "video" }, { blob: new Blob() }, { duration: 305 }]) assert.equal(canAddVoiceTake({ assets: [] }, { ...asset, ...patch }), "invalid-take");
});
test("voice layers preserve source identity and captured timeline position with fresh clip IDs", () => {
  const a = voiceLayer(asset, 4.5), b = voiceLayer(asset, 4.5);
  assert.notEqual(a.id, b.id); assert.equal(a.assetId, asset.id); assert.equal(a.start, 4.5);
  assert.equal(a.inPoint, 0); assert.equal(a.outPoint, 2); assert.deepEqual(a.audio, { role: "voice" });
  assert.throws(() => voiceLayer(asset, -1)); assert.throws(() => voiceLayer(asset, Infinity));
  assert.equal(MAX_VOICE_TAKES, 8); assert.equal(MAX_VOICE_SECONDS, 300);
});
test("permission, device and capture failures retain distinct user-facing causes", () => {
  assert.equal(recordingErrorCode(new DOMException("no", "NotAllowedError")), "permission");
  assert.equal(recordingErrorCode(new DOMException("no", "NotFoundError")), "missing-device");
  assert.equal(recordingErrorCode(new DOMException("no", "NotReadableError")), "busy-device");
  assert.equal(recordingErrorCode(new DOMException("no", "SecurityError")), "insecure");
  assert.equal(recordingErrorCode(new Error("device-lost")), "device-lost");
  assert.equal(recordingErrorCode(new Error("other")), "failed");
});

test("capture completion, cancellation and device loss release their microphone tracks", async () => {
  const previousRecorder = globalThis.MediaRecorder;
  const previousClock = Object.getOwnPropertyDescriptor(performance, "now");
  let now = 0;
  class Track extends EventTarget {
    readyState = "live";
    stopCount = 0;
    stop() { this.readyState = "ended"; this.stopCount++; }
  }
  class Recorder {
    static isTypeSupported(type) { return type.startsWith("audio/webm"); }
    constructor(_stream, options) { this.mimeType = options.mimeType; this.state = "inactive"; }
    start() { this.state = "recording"; }
    pause() { this.state = "paused"; }
    resume() { this.state = "recording"; }
    stop() {
      this.state = "inactive";
      queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(["recorded voice"]) }); this.onstop?.(); });
    }
  }
  globalThis.MediaRecorder = Recorder;
  Object.defineProperty(performance, "now", { configurable: true, value: () => now });
  const stream = () => { const track = new Track(); return { track, getAudioTracks: () => [track], getTracks: () => [track] }; };
  try {
    const normal = stream(), capture = captureVoice(normal, () => {});
    now = 1000; capture.pause(); now = 6000; capture.resume(); now = 7000; capture.stop();
    const take = await capture.result;
    assert.equal(take.elapsed, 2); assert.equal(await take.blob.text(), "recorded voice");
    assert.equal(normal.track.readyState, "ended"); assert.equal(normal.track.stopCount, 1);
    const cancelled = stream(), aborted = captureVoice(cancelled, () => {});
    aborted.cancel(); await assert.rejects(aborted.result, { name: "AbortError" });
    assert.equal(cancelled.track.readyState, "ended");
    const lost = stream(), failed = captureVoice(lost, () => {});
    lost.track.dispatchEvent(new Event("ended"));
    await assert.rejects(failed.result, /device-lost/); assert.equal(lost.track.readyState, "ended");
  } finally {
    if (previousRecorder === undefined) delete globalThis.MediaRecorder; else globalThis.MediaRecorder = previousRecorder;
    if (previousClock) Object.defineProperty(performance, "now", previousClock); else delete performance.now;
  }
});
