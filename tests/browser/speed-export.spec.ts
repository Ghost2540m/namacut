import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { MediaAsset, TimelineClip } from "../../lib/editor/model";
import type { exportTimeline } from "../../lib/editor/export-video";

function browserModule(file: string): string {
  const code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  return code.replace(/from\s+["'](\.[^"']+)["']/g, (_match, relative: string) => `from "data:text/javascript;base64,${Buffer.from(browserModule(path.resolve(path.dirname(file), relative + (path.extname(relative) ? "" : ".ts")))).toString("base64")}"`);
}
const engine = browserModule(fileURLToPath(new URL("../../lib/editor/export-video.ts", import.meta.url)));
declare global { interface Window { __speedExport: { exportTimeline: typeof exportTimeline; asset: MediaAsset; urls: Set<string>; contexts: AudioContext[] } } }

async function prepare(page: Page) {
  await page.setContent("<!doctype html><html><body><h1>Speed, ramp and freeze export test</h1></body></html>");
  await page.addScriptTag({ type: "module", content: `${engine}\nwindow.__speedExport = { exportTimeline, urls: new Set(), contexts: [] };` });
  await page.waitForFunction(() => Boolean(window.__speedExport));
  await page.evaluate(async () => {
    const state = window.__speedExport, nativeCreate = URL.createObjectURL.bind(URL), nativeRevoke = URL.revokeObjectURL.bind(URL), NativeContext = AudioContext;
    URL.createObjectURL = (blob) => { const url = nativeCreate(blob); state.urls.add(url); return url; };
    URL.revokeObjectURL = (url) => { state.urls.delete(url); nativeRevoke(url); };
    window.AudioContext = class extends NativeContext { constructor(options?: AudioContextOptions) { super(options); state.contexts.push(this); } };
    const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
    const picture = canvas.getContext("2d")!, stream = canvas.captureStream(30), audio = new AudioContext(); await audio.resume();
    const oscillator = audio.createOscillator(), gain = audio.createGain(), destination = audio.createMediaStreamDestination();
    oscillator.frequency.value = 440; gain.gain.value = .15; oscillator.connect(gain).connect(destination); oscillator.start();
    destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    const chunks: Blob[] = [], recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8,opus" });
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise<void>((resolve, reject) => { recorder.onstop = () => resolve(); recorder.onerror = () => reject(new Error("Could not create speed fixture")); });
    let frame = 0; const start = performance.now();
    const draw = () => { picture.fillStyle = performance.now() - start < 800 ? "#ff0000" : "#0000ff"; picture.fillRect(0, 0, canvas.width, canvas.height); frame = requestAnimationFrame(draw); };
    try {
      draw(); recorder.start(100); await new Promise((resolve) => setTimeout(resolve, 2200)); recorder.stop(); await stopped;
      state.asset = { id: "source", name: "red-then-blue.webm", blob: new Blob(chunks, { type: "video/webm" }), type: "video/webm", kind: "video", width: 320, height: 180, duration: 2 };
    } finally { cancelAnimationFrame(frame); if (recorder.state !== "inactive") recorder.stop(); oscillator.stop(); stream.getTracks().forEach((track) => track.stop()); await audio.close(); }
  });
}

async function expectClean(page: Page) {
  expect(await page.evaluate(() => ({ media: document.querySelectorAll("video,audio").length, urls: window.__speedExport.urls.size, contexts: window.__speedExport.contexts.filter((context) => context.state !== "closed").length }))).toEqual({ media: 0, urls: 0, contexts: 0 });
}

test("real rate, ramp, freeze and speed-transition exports encode the intended duration and pictures", async ({ page }) => {
  await prepare(page);
  const results = await page.evaluate(async () => {
    const state = window.__speedExport;
    const base: TimelineClip = { id: "clip", assetId: state.asset.id, name: "Clip", inPoint: 0, outPoint: 2, volume: .8 };
    const cases: { name: string; clips: TimelineClip[]; expected: number; freeze?: boolean }[] = [
      { name: "rate", clips: [{ ...base, playback: { rate: 2 } }], expected: 1 },
      { name: "ramp", clips: [{ ...base, playback: { ramp: { from: .5, to: 2 } } }], expected: 2 * Math.log(4) / 1.5 },
      { name: "freeze", clips: [{ ...base, playback: { freeze: { at: .4, duration: .8 } } }], expected: .8, freeze: true },
      { name: "speed-transition", clips: [{ ...base, playback: { rate: 2 }, transition: { type: "dissolve", duration: .2 } }, { ...base, id: "next" }], expected: 2.8 },
    ];
    const results = [];
    for (const item of cases) {
      const progress: number[] = [], blob = await state.exportTimeline({ assets: [state.asset], clips: item.clips, width: 320, height: 180, format: "webm", onProgress: (value) => progress.push(value) });
      const audio = new AudioContext();
      let duration = 0, rms = 0;
      try { const decoded = await audio.decodeAudioData(await blob.arrayBuffer()); duration = decoded.duration; const samples = decoded.getChannelData(0); for (const sample of samples) rms += sample * sample; rms = Math.sqrt(rms / samples.length); }
      finally { await audio.close(); }
      const video = document.createElement("video"), url = URL.createObjectURL(blob); video.muted = true;
      const pixels: number[][] = [];
      try {
        await new Promise<void>((resolve, reject) => { video.onloadeddata = () => resolve(); video.onerror = () => reject(new Error("Cannot decode speed export")); video.src = url; });
        const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180; const context = canvas.getContext("2d")!;
        for (const at of [item.expected * .1, item.expected * .7]) { await new Promise<void>((resolve) => { video.onseeked = () => resolve(); video.currentTime = at; }); context.drawImage(video, 0, 0); pixels.push([...context.getImageData(160, 90, 1, 1).data].slice(0, 3)); }
      } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
      results.push({ name: item.name, duration, expected: item.expected, freeze: item.freeze, rms, pixels, progress });
    }
    return results;
  });
  for (const result of results) {
    expect(Math.abs(result.duration - result.expected), result.name).toBeLessThan(.24);
    expect(result.progress[0]).toBe(0); expect(result.progress.at(-1)).toBe(1);
    expect(result.progress.every((value, index) => index === 0 || value >= result.progress[index - 1])).toBe(true);
    expect(result.pixels[0][0], result.name).toBeGreaterThan(170); expect(result.pixels[0][2], result.name).toBeLessThan(70);
    if (result.freeze) { expect(result.pixels[1][0]).toBeGreaterThan(170); expect(result.rms).toBeLessThan(.001); }
    else { expect(result.pixels[1][2], result.name).toBeGreaterThan(170); expect(result.rms, result.name).toBeGreaterThan(.01); }
  }
  await expectClean(page);
});

test("a frozen export advances progress, can be cancelled and releases all media resources", async ({ page }) => {
  await prepare(page);
  const result = await page.evaluate(async () => {
    const state = window.__speedExport, abort = new AbortController(), progress: number[] = [];
    try {
      await state.exportTimeline({ assets: [state.asset], clips: [{ id: "freeze", assetId: state.asset.id, name: "Freeze", inPoint: 0, outPoint: 2, volume: 1, playback: { freeze: { at: .4, duration: 10 } } }], format: "webm", width: 320, height: 180, signal: abort.signal, onProgress: (value) => { progress.push(value); if (value >= .03) abort.abort(); } });
      return { name: "completed", progress };
    } catch (error) { return { name: error instanceof Error ? error.name : "unknown", progress }; }
  });
  expect(result.name).toBe("AbortError"); expect(Math.max(...result.progress)).toBeGreaterThanOrEqual(.03); expect(result.progress).not.toContain(1);
  await expectClean(page);
});
