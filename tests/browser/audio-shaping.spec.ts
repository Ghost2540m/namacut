import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { MediaAsset, OverlayClip, TimelineClip } from "../../lib/editor/model";
import type { exportTimeline } from "../../lib/editor/export-video";

declare global {
  interface Window { __namacutAudioExport: typeof exportTimeline }
}

function browserModule(file: string): string {
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  return code.replace(/from\s+["'](\.[^"']+)["']/g, (_match, relative: string) => {
    const dependency = path.resolve(path.dirname(file), relative + (path.extname(relative) ? "" : ".ts"));
    return `from "data:text/javascript;base64,${Buffer.from(browserModule(dependency)).toString("base64")}"`;
  });
}

const engineModule = browserModule(fileURLToPath(new URL("../../lib/editor/export-video.ts", import.meta.url)));

test("records source/layer fades, ducks music during audible voice, releases over silence and cleans up", async ({ page }) => {
  const runtimeErrors: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  await page.setContent("<!doctype html><html><body><h1>NamaCut audio shaping</h1></body></html>");
  await page.addScriptTag({ type: "module", content: `${engineModule}\nwindow.__namacutAudioExport = exportTimeline;` });
  await page.waitForFunction(() => Boolean(window.__namacutAudioExport));
  const result = await page.evaluate(async () => {
    const objectUrls = new Set<string>();
    const audioContexts: AudioContext[] = [];
    const createUrl = URL.createObjectURL.bind(URL);
    const revokeUrl = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { const url = createUrl(blob); objectUrls.add(url); return url; };
    URL.revokeObjectURL = (url) => { objectUrls.delete(url); revokeUrl(url); };
    const NativeAudioContext = AudioContext;
    window.AudioContext = class extends NativeAudioContext {
      constructor(options?: AudioContextOptions) { super(options); audioContexts.push(this); }
    };

    // Generate actual source media with a constant tone. It is muted during the
    // layered mix, then exported on its own to cover the base-track envelope too.
    const canvas = document.createElement("canvas"); canvas.width = 160; canvas.height = 90;
    const context = canvas.getContext("2d")!;
    const stream = canvas.captureStream(30);
    const sourceAudio = new AudioContext(); await sourceAudio.resume();
    const oscillator = sourceAudio.createOscillator(); oscillator.frequency.value = 220;
    const sourceGain = sourceAudio.createGain(); sourceGain.gain.value = 0.3;
    const destination = sourceAudio.createMediaStreamDestination();
    oscillator.connect(sourceGain).connect(destination); oscillator.start();
    destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8,opus" });
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise<void>((resolve, reject) => {
      recorder.onstop = () => resolve(); recorder.onerror = () => reject(new Error("Audio fixture recording failed"));
    });
    let frame = 0;
    function draw() { context.fillStyle = "#f00"; context.fillRect(0, 0, 160, 90); frame = requestAnimationFrame(draw); }
    try {
      draw(); recorder.start(100);
      await new Promise((resolve) => setTimeout(resolve, 3200));
      recorder.stop(); await stopped;
    } finally {
      cancelAnimationFrame(frame); oscillator.stop();
      if (recorder.state !== "inactive") recorder.stop();
      stream.getTracks().forEach((track) => track.stop()); await sourceAudio.close();
    }

    function waveAsset(id: string, voice: boolean): MediaAsset {
      const rate = 24000; const samples = rate * 3;
      const data = new ArrayBuffer(44 + samples * 2); const view = new DataView(data);
      function ascii(at: number, text: string) { [...text].forEach((character, index) => view.setUint8(at + index, character.charCodeAt(0))); }
      ascii(0, "RIFF"); view.setUint32(4, data.byteLength - 8, true); ascii(8, "WAVEfmt ");
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
      view.setUint16(32, 2, true); view.setUint16(34, 16, true);
      ascii(36, "data"); view.setUint32(40, samples * 2, true);
      for (let index = 0; index < samples; index++) {
        const time = index / rate;
        const amplitude = voice ? (time >= 1 && time < 1.4 ? 0.3 : 0) : 0.4;
        view.setInt16(44 + index * 2, Math.round(Math.sin(time * Math.PI * 2 * (voice ? 880 : 440)) * amplitude * 32767), true);
      }
      return { id, name: `${id}.wav`, blob: new Blob([data], { type: "audio/wav" }), kind: "audio", duration: 3, width: 0, height: 0, type: "audio/wav" };
    }
    const assets: MediaAsset[] = [
      { id: "base", name: "base.webm", blob: new Blob(chunks, { type: "video/webm" }), duration: 3.2, width: 160, height: 90, type: "video/webm" },
      waveAsset("music", false), waveAsset("voice", true),
    ];
    const clips: TimelineClip[] = [{ id: "base", assetId: "base", name: "Base", inPoint: 0, outPoint: 3, volume: 0 }];
    const overlays: OverlayClip[] = [
      { id: "music", assetId: "music", name: "Music", start: 0, inPoint: 0, outPoint: 3, volume: 0.8, audio: { role: "music", ducking: true, fadeIn: 0.3, fadeOut: 0.3 } },
      // Quiet playback isolates the music ratio, while the original voice PCM
      // retains clear activity and silence for the detector to distinguish.
      { id: "voice", assetId: "voice", name: "Voice", start: 0, inPoint: 0, outPoint: 3, volume: 0.01, audio: { role: "voice" } },
    ];

    async function inspect(blob: Blob) {
      const audio = new AudioContext();
      try {
        const bytes = await blob.arrayBuffer();
        const decoded = await audio.decodeAudioData(bytes.slice(0));
        const samples = decoded.getChannelData(0);
        function rms(from: number, to: number) {
          let sum = 0; let count = 0;
          for (let index = Math.floor(from * decoded.sampleRate); index < Math.min(samples.length, to * decoded.sampleRate); index++) { sum += samples[index] * samples[index]; count++; }
          return Math.sqrt(sum / Math.max(1, count));
        }
        return {
          signature: [...new Uint8Array(bytes, 0, 4)], duration: decoded.duration,
          start: rms(0.02, 0.08), normal: rms(0.55, 0.75), ducked: rms(1.12, 1.32),
          released: rms(1.9, 2.1), end: rms(decoded.duration - 0.06, decoded.duration - 0.01),
        };
      } finally { await audio.close(); }
    }
    const layered = await inspect(await window.__namacutAudioExport({ assets, clips, overlays, width: 160, height: 90, format: "webm" }));
    const source = await inspect(await window.__namacutAudioExport({ assets, clips: [{ ...clips[0], volume: 0.7, audio: { fadeIn: 0.3, fadeOut: 0.3 } }], width: 160, height: 90, format: "webm" }));
    return {
      layered, source,
      cleanup: {
        mediaElements: document.querySelectorAll("video,audio").length,
        objectUrls: objectUrls.size,
        openAudioContexts: audioContexts.filter((audio) => audio.state !== "closed").length,
        fixtureTracksEnded: stream.getTracks().every((track) => track.readyState === "ended"),
      },
    };
  });

  for (const output of [result.layered, result.source]) {
    expect(output.signature).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(output.duration).toBeGreaterThan(2.8); expect(output.duration).toBeLessThan(3.3);
    expect(output.normal).toBeGreaterThan(0.08);
    expect(output.start / output.normal).toBeLessThan(0.5);
    expect(output.end / output.normal).toBeLessThan(0.5);
  }
  expect(result.layered.ducked / result.layered.normal).toBeGreaterThan(0.1);
  expect(result.layered.ducked / result.layered.normal).toBeLessThan(0.4);
  expect(result.layered.released / result.layered.normal).toBeGreaterThan(0.8);
  expect(result.layered.released / result.layered.normal).toBeLessThan(1.2);
  // An unmarked source tone does not duck during the voice interval used above.
  expect(result.source.ducked / result.source.normal).toBeGreaterThan(0.8);
  expect(result.source.ducked / result.source.normal).toBeLessThan(1.2);
  expect(result.cleanup).toEqual({ mediaElements: 0, objectUrls: 0, openAudioContexts: 0, fixtureTracksEnded: true });
  expect(runtimeErrors).toEqual([]);
});
