import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { MediaAsset, OverlayClip, TimelineClip } from "../../lib/editor/model";
import type { exportTimeline, getSupportedExportFormats } from "../../lib/editor/export-video";

type ExportTestState = {
  exportTimeline: typeof exportTimeline;
  getSupportedExportFormats: typeof getSupportedExportFormats;
  assets: MediaAsset[];
  clips: TimelineClip[];
  overlays: OverlayClip[];
  objectUrls: Set<string>;
  audioContexts: AudioContext[];
};

declare global {
  interface Window {
    __namacutExportTest: ExportTestState;
  }
}

// Exercise the real engine without repeating the editor's UI integration test.
// Relative dependencies become browser ES modules; no dev-server internals or
// machine-specific runtime/browser paths are needed.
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

async function prepareEngine(page: Page) {
  await page.setContent("<!doctype html><html><body><h1>NamaCut export engine</h1></body></html>");
  await page.addScriptTag({ type: "module", content: `${engineModule}
    window.__namacutExportTest = { exportTimeline, getSupportedExportFormats,
      assets: [], clips: [], overlays: [], objectUrls: new Set(), audioContexts: [] };` });
  await page.waitForFunction(() => Boolean(window.__namacutExportTest));
  await page.evaluate(async () => {
    const state = window.__namacutExportTest;
    const createUrl = URL.createObjectURL.bind(URL);
    const revokeUrl = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { const url = createUrl(blob); state.objectUrls.add(url); return url; };
    URL.revokeObjectURL = (url) => { state.objectUrls.delete(url); revokeUrl(url); };
    const NativeAudioContext = AudioContext;
    window.AudioContext = class extends NativeAudioContext {
      constructor(options?: AudioContextOptions) { super(options); state.audioContexts.push(this); }
    };

    async function videoAsset(id: string, color: string, frequency: number): Promise<MediaAsset> {
      const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
      const context = canvas.getContext("2d")!;
      const stream = canvas.captureStream(30);
      const audio = new AudioContext(); await audio.resume();
      const oscillator = audio.createOscillator(); oscillator.frequency.value = frequency;
      const gain = audio.createGain(); gain.gain.value = 0.15;
      const destination = audio.createMediaStreamDestination();
      oscillator.connect(gain).connect(destination); oscillator.start();
      destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8,opus" });
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      const stopped = new Promise<void>((resolve, reject) => {
        recorder.onstop = () => resolve(); recorder.onerror = () => reject(new Error("Fixture recording failed"));
      });
      let frame = 0;
      function draw() { context.fillStyle = color; context.fillRect(0, 0, 320, 180); frame = requestAnimationFrame(draw); }
      try {
        draw(); recorder.start(100);
        await new Promise((resolve) => setTimeout(resolve, 2100));
        recorder.stop(); await stopped;
        return { id, name: `${id}.webm`, blob: new Blob(chunks, { type: "video/webm" }), duration: 2, width: 320, height: 180, type: "video/webm", kind: "video" };
      } finally {
        cancelAnimationFrame(frame); oscillator.stop();
        if (recorder.state !== "inactive") recorder.stop();
        stream.getTracks().forEach((track) => track.stop()); await audio.close();
      }
    }

    function audioAsset(): MediaAsset {
      const rate = 48000; const samples = rate * 3;
      const buffer = new ArrayBuffer(44 + samples * 2); const view = new DataView(buffer);
      function ascii(at: number, text: string) { [...text].forEach((character, index) => view.setUint8(at + index, character.charCodeAt(0))); }
      ascii(0, "RIFF"); view.setUint32(4, 36 + samples * 2, true); ascii(8, "WAVEfmt ");
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
      view.setUint16(32, 2, true); view.setUint16(34, 16, true);
      ascii(36, "data"); view.setUint32(40, samples * 2, true);
      for (let index = 0; index < samples; index++) view.setInt16(44 + index * 2, Math.round(Math.sin(index / rate * 2 * Math.PI * 880) * 0.12 * 32767), true);
      return { id: "music", name: "music.wav", blob: new Blob([buffer], { type: "audio/wav" }), duration: 3, width: 0, height: 0, type: "audio/wav", kind: "audio" };
    }

    state.assets = [await videoAsset("red", "#ff0000", 440), await videoAsset("blue", "#0000ff", 660), audioAsset()];
    state.clips = state.assets.slice(0, 2).map((source, index) => ({
      id: `clip${index}`, assetId: source.id, name: source.name, inPoint: 0.3, outPoint: 1.3, volume: 0,
      ...(index === 0 ? { appearance: { brightness: 0.7, saturation: 0, title: "NAMACUT", titlePosition: "center" as const, textColor: "#ffffff", fadeIn: 0.4 } } : {}),
    }));
    state.overlays = [
      { id: "pip", assetId: "blue", name: "Blue PIP", start: 0.2, inPoint: 0.3, outPoint: 1, volume: 0, x: 0.6, y: 0.05, width: 0.3 },
      { id: "sound", assetId: "music", name: "Music", start: 0.25, inPoint: 0.1, outPoint: 1.6, volume: 0.7 },
    ];
  });
}

async function expectCleanEngine(page: Page) {
  const cleanup = await page.evaluate(() => ({
    mediaElements: document.querySelectorAll("video,audio").length,
    objectUrls: window.__namacutExportTest.objectUrls.size,
    openAudioContexts: window.__namacutExportTest.audioContexts.filter((context) => context.state !== "closed").length,
  }));
  expect(cleanup).toEqual({ mediaElements: 0, objectUrls: 0, openAudioContexts: 0 });
}

for (const format of ["webm", "mp4"] as const) {
  test(`${format.toUpperCase()} encodes cuts, color, fade, title, picture-in-picture and timed layer audio`, async ({ page }) => {
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(error.message));
    await prepareEngine(page);
    const formats = await page.evaluate(() => window.__namacutExportTest.getSupportedExportFormats());
    if (format === "mp4") test.skip(!formats.includes("mp4"), "This browser does not support MP4 recording.");
    else expect(formats).toContain("webm");

    const result = await page.evaluate(async (format) => {
      const state = window.__namacutExportTest;
      const progress: number[] = [];
      let blob: Blob;
      try {
        blob = await state.exportTimeline({ assets: state.assets, clips: state.clips, overlays: state.overlays, format, width: 320, height: 180, onProgress: (value) => progress.push(value) });
      } catch (error) {
        return { errorCode: (error as { code?: string }).code, errorMessage: String(error) };
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const header = String.fromCharCode(...bytes.subarray(0, 64));
      const audioContext = new AudioContext();
      let audio;
      try {
        const decoded = await audioContext.decodeAudioData(bytes.buffer.slice(0));
        const samples = decoded.getChannelData(0);
        function peakAt(from: number, to: number) {
          let peak = 0;
          for (let index = Math.floor(from * decoded.sampleRate); index < Math.min(samples.length, to * decoded.sampleRate); index++) peak = Math.max(peak, Math.abs(samples[index]));
          return peak;
        }
        audio = { duration: decoded.duration, early: peakAt(0, 0.1), active: peakAt(0.4, 1.2), late: peakAt(1.88, 1.98) };
      } finally { await audioContext.close(); }

      const video = document.createElement("video"); video.muted = true;
      const url = URL.createObjectURL(blob);
      try {
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve(); video.onerror = () => reject(new Error("Exported video is not decodable")); video.src = url;
        });
        const canvas = document.createElement("canvas"); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
        const context = canvas.getContext("2d")!;
        async function frameAt(time: number) {
          await new Promise<void>((resolve, reject) => {
            video.onseeked = () => resolve(); video.onerror = () => reject(new Error("Exported video is not seekable")); video.currentTime = time;
          });
          context.drawImage(video, 0, 0);
        }
        const pixel = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data);
        await frameAt(0.08); const earlyColor = pixel(10, 10);
        await frameAt(0.5); const baseColor = pixel(10, 10);
        const pipColor = pixel(Math.round(canvas.width * 0.72), Math.round(canvas.height * 0.15));
        const title = context.getImageData(canvas.width * 0.2, canvas.height * 0.35, canvas.width * 0.6, canvas.height * 0.3).data;
        let whitePixels = 0;
        for (let index = 0; index < title.length; index += 4) if (title[index] > 180 && title[index + 1] > 180 && title[index + 2] > 180) whitePixels++;
        await frameAt(1.5); const secondColor = pixel(10, 10);
        return {
          output: { bytes: bytes.length, type: blob.type, ftyp: header.includes("ftyp"), ebml: Array.from(bytes.subarray(0, 4)), dimensions: [canvas.width, canvas.height], audio, earlyColor, baseColor, pipColor, secondColor, whitePixels,
            progressStart: progress[0], progressEnd: progress[progress.length - 1], monotonic: progress.every((value, index) => index === 0 || value >= progress[index - 1]) },
        };
      } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
    }, format);

    await expectCleanEngine(page);
    if (format === "mp4") test.skip(result.errorCode === "unsupported-format", "This browser advertises MP4 but has no working MP4 audio/video encoder.");
    expect(result.errorCode, result.errorMessage).toBeUndefined();
    const output = result.output!;
    expect(output.type).toMatch(new RegExp(`^video/${format}`));
    if (format === "mp4") expect(output.ftyp).toBe(true);
    else expect(output.ebml).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(output.bytes).toBeGreaterThan(2000);
    expect(output.dimensions).toEqual([320, 180]);
    expect(output.audio.duration).toBeGreaterThan(1.8);
    expect(output.audio.duration).toBeLessThan(2.5);
    // Main clips and PIP contain tones but are muted. Only the timed WAV layer
    // may be audible, proving its trim/start/end and the exported audio mix.
    expect(output.audio.active).toBeGreaterThan(0.03);
    expect(output.audio.early).toBeLessThan(0.01);
    expect(output.audio.late).toBeLessThan(0.01);
    expect(Math.abs(output.baseColor[0] - output.baseColor[2])).toBeLessThan(12);
    expect(output.baseColor[0]).toBeGreaterThan(15);
    expect(output.baseColor[0]).toBeLessThan(100);
    expect(output.earlyColor[0]).toBeLessThan(output.baseColor[0] * 0.7);
    expect(output.pipColor[2]).toBeGreaterThan(180);
    expect(output.pipColor[0]).toBeLessThan(30);
    expect(output.whitePixels).toBeGreaterThan(30);
    expect(output.secondColor[2]).toBeGreaterThan(180);
    expect(output.progressStart).toBe(0);
    expect(output.progressEnd).toBe(1);
    expect(output.monotonic).toBe(true);
    expect(runtimeErrors).toEqual([]);
  });
}

test("exports portrait Full HD and releases media resources", async ({ page }) => {
  await prepareEngine(page);
  const dimensions = await page.evaluate(async () => {
    const state = window.__namacutExportTest;
    const blob = await state.exportTimeline({ assets: state.assets, clips: [{ ...state.clips[0], inPoint: 0.3, outPoint: 0.7 }], format: "webm", width: 1080, height: 1920 });
    const video = document.createElement("video"); const url = URL.createObjectURL(blob);
    try {
      await new Promise<void>((resolve, reject) => { video.onloadedmetadata = () => resolve(); video.onerror = () => reject(new Error("Portrait export is not decodable")); video.src = url; });
      return [video.videoWidth, video.videoHeight];
    } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
  });
  expect(dimensions).toEqual([1080, 1920]);
  await expectCleanEngine(page);
});

test("cancels rendering, rejects unsupported and invalid requests, and cleans up", async ({ page }) => {
  const runtimeErrors: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  await prepareEngine(page);
  const result = await page.evaluate(async () => {
    const state = window.__namacutExportTest;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 350);
    let abortName = "";
    try { await state.exportTimeline({ assets: state.assets, clips: state.clips, overlays: state.overlays, format: "webm", width: 320, height: 180, signal: controller.signal }); }
    catch (error) { abortName = (error as Error).name; }
    finally { clearTimeout(timer); }
    const afterAbort = { elements: document.querySelectorAll("video,audio").length, urls: state.objectUrls.size, openAudio: state.audioContexts.filter((context) => context.state !== "closed").length };
    const originalSupported = MediaRecorder.isTypeSupported;
    let unsupportedCode = "";
    try {
      MediaRecorder.isTypeSupported = (type) => !type.startsWith("video/mp4") && originalSupported.call(MediaRecorder, type);
      try { await state.exportTimeline({ assets: state.assets, clips: state.clips, format: "mp4" }); }
      catch (error) { unsupportedCode = (error as { code: string }).code; }
    } finally { MediaRecorder.isTypeSupported = originalSupported; }
    let invalidCode = "";
    try { await state.exportTimeline({ assets: state.assets, clips: [], format: "webm" }); }
    catch (error) { invalidCode = (error as { code: string }).code; }
    return { abortName, afterAbort, unsupportedCode, invalidCode };
  });
  expect(result.abortName).toBe("AbortError");
  expect(result.afterAbort).toEqual({ elements: 0, urls: 0, openAudio: 0 });
  expect(result.unsupportedCode).toBe("unsupported-format");
  expect(result.invalidCode).toBe("invalid-timeline");
  await expectCleanEngine(page);
  expect(runtimeErrors).toEqual([]);
});
