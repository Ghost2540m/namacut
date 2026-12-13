import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";
import type { MediaAsset, TimelineClip } from "../../lib/editor/model";
import type { exportTimeline } from "../../lib/editor/export-video";
import { importTestVideos, openTestEditor } from "./helpers/editor-fixtures";

function browserModule(file: string): string {
  const code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  return code.replace(/from\s+["'](\.[^"']+)["']/g, (_match, relative: string) => `from "data:text/javascript;base64,${Buffer.from(browserModule(path.resolve(path.dirname(file), relative + (path.extname(relative) ? "" : ".ts")))).toString("base64")}"`);
}
const engine = browserModule(fileURLToPath(new URL("../../lib/editor/export-video.ts", import.meta.url)));
declare global { interface Window { __transitionTest: { exportTimeline: typeof exportTimeline; assets: MediaAsset[]; clips: TimelineClip[] } } }

async function prepare(page: Page) {
  await page.setContent("<!doctype html><html><body>Transition output verification</body></html>");
  await page.addScriptTag({ type: "module", content: `${engine}\nwindow.__transitionTest = { exportTimeline, assets: [], clips: [] };` });
  await page.waitForFunction(() => Boolean(window.__transitionTest));
  await page.evaluate(async () => {
    const assets: MediaAsset[] = [];
    for (const [id, color, frequency] of [["red", "#ff0000", 440], ["blue", "#0000ff", 660]] as const) {
      const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
      const context = canvas.getContext("2d")!, stream = canvas.captureStream(30);
      const audio = new AudioContext(); await audio.resume();
      const oscillator = audio.createOscillator(), gain = audio.createGain(), destination = audio.createMediaStreamDestination();
      oscillator.frequency.value = frequency; gain.gain.value = .15; oscillator.connect(gain).connect(destination); oscillator.start();
      destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
      const chunks: Blob[] = [], recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8,opus" });
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
      let frame = 0;
      const draw = () => { context.fillStyle = color; context.fillRect(0, 0, 320, 180); frame = requestAnimationFrame(draw); };
      try {
        draw(); recorder.start(100); await new Promise((resolve) => setTimeout(resolve, 2100)); recorder.stop(); await stopped;
        assets.push({ id, name: `${id}.webm`, blob: new Blob(chunks, { type: "video/webm" }), duration: 2, width: 320, height: 180, type: "video/webm", kind: "video" });
      } finally { cancelAnimationFrame(frame); oscillator.stop(); stream.getTracks().forEach((track) => track.stop()); await audio.close(); }
    }
    window.__transitionTest.assets = assets;
    window.__transitionTest.clips = assets.map((asset, index) => ({ id: `clip-${index}`, assetId: asset.id, name: asset.name, inPoint: .2, outPoint: 1.8, volume: .8 }));
  });
}

for (const type of ["dissolve", "dip-black", "slide-left"] as const) {
  test(`encodes a real ${type} overlap, audio mix and reduced timeline duration`, async ({ page }) => {
    const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
    await prepare(page);
    const result = await page.evaluate(async (type) => {
      const state = window.__transitionTest, clips = state.clips.map((clip, index) => index === 0 ? { ...clip, transition: { type, duration: .6 } } : clip);
      const progress: number[] = [];
      const blob = await state.exportTimeline({ clips, assets: state.assets, format: "webm", width: 320, height: 180, onProgress: (value) => progress.push(value) });
      const bytes = await blob.arrayBuffer(), audio = new AudioContext();
      let duration = 0, before = 0, middle = 0;
      try {
        const decoded = await audio.decodeAudioData(bytes.slice(0)); duration = decoded.duration;
        const samples = decoded.getChannelData(0);
        const rms = (from: number, to: number) => { let sum = 0, count = 0; for (let i = Math.floor(from * decoded.sampleRate); i < Math.min(samples.length, to * decoded.sampleRate); i++) { sum += samples[i] ** 2; count++; } return Math.sqrt(sum / count); };
        before = rms(.4, .7); middle = rms(1.27, 1.33);
      } finally { await audio.close(); }
      const video = document.createElement("video"), url = URL.createObjectURL(blob); video.muted = true;
      try {
        await new Promise<void>((resolve, reject) => { video.onloadeddata = () => resolve(); video.onerror = () => reject(new Error("Cannot decode transition export")); video.src = url; });
        const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180; const context = canvas.getContext("2d")!;
        const at = async (time: number) => { await new Promise<void>((resolve) => { video.onseeked = () => resolve(); video.currentTime = time; }); context.drawImage(video, 0, 0); return [80, 160, 240].map((x) => [...context.getImageData(x, 90, 1, 1).data].slice(0, 3)); };
        return { duration, before, middle, first: await at(.4), blend: await at(1.3), last: await at(2.2), progress, media: document.querySelectorAll("video,audio").length, signature: [...new Uint8Array(bytes).subarray(0, 4)] };
      } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
    }, type);
    expect(result.signature).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(result.duration).toBeGreaterThan(2.35); expect(result.duration).toBeLessThan(2.9);
    expect(result.first[1][0]).toBeGreaterThan(200); expect(result.last[1][2]).toBeGreaterThan(200);
    expect(result.before).toBeGreaterThan(.04);
    if (type === "dissolve") { expect(result.blend[1][0]).toBeGreaterThan(65); expect(result.blend[1][2]).toBeGreaterThan(65); expect(result.middle).toBeGreaterThan(.025); }
    if (type === "dip-black") { expect(result.blend[1][0]).toBeLessThan(55); expect(result.blend[1][2]).toBeLessThan(55); expect(result.middle).toBeLessThan(result.before * .4); }
    if (type === "slide-left") { expect(result.blend[0][0]).toBeGreaterThan(180); expect(result.blend[2][2]).toBeGreaterThan(180); }
    expect(result.progress[0]).toBe(0); expect(result.progress.at(-1)).toBe(1);
    expect(result.progress.every((value, index) => index === 0 || value >= result.progress[index - 1])).toBe(true);
    expect(result.media).toBe(0); expect(errors).toEqual([]);
  });
}

test("cancels an active overlap and releases both decoders", async ({ page }) => {
  await prepare(page);
  const result = await page.evaluate(async () => {
    const state = window.__transitionTest, controller = new AbortController();
    const clips = [{ ...state.clips[0], transition: { type: "dissolve" as const, duration: .6 } }, state.clips[1]];
    let errorName = "";
    try { await state.exportTimeline({ clips, assets: state.assets, width: 320, height: 180, signal: controller.signal, onProgress: (value) => { if (value > .45) controller.abort(); } }); }
    catch (error) { errorName = (error as Error).name; }
    return { errorName, media: document.querySelectorAll("video,audio").length };
  });
  expect(result).toEqual({ errorName: "AbortError", media: 0 });
});

test("transition controls blend the paused preview and retain settings after reload", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openTestEditor(page);
  await importTestVideos(page);
  for (const index of [0, 1]) {
    await page.locator(".editor-timeline-clip-body").nth(index).click();
    await page.getByRole("spinbutton", { name: "Clip in point", exact: true }).fill("0.2");
    await page.getByRole("spinbutton", { name: "Clip out point", exact: true }).fill("1.8");
  }
  await page.locator(".editor-timeline-clip-body").first().click();
  await page.getByRole("combobox", { name: "Transition type", exact: true }).selectOption("dissolve");
  await page.getByRole("spinbutton", { name: "Transition duration", exact: true }).fill("0.6");
  await expect(page.getByRole("slider", { name: "Playhead", exact: true })).toHaveAttribute("max", "2.6");
  await expect(page.locator(".editor-transition-region")).toContainText("dissolve · 0.60s");
  const seek = async (time: number) => {
    await page.getByRole("slider", { name: "Playhead", exact: true }).evaluate((element: HTMLInputElement, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, String(value));
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }, time);
  };
  const pixel = () => page.locator("canvas[role=img]").evaluate((canvas: HTMLCanvasElement) => {
    const color = canvas.getContext("2d")!.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data;
    return { red: color[0], blue: color[2] };
  });
  await seek(.4);
  await expect.poll(async () => (await pixel()).red).toBeGreaterThan(200);
  await seek(1.3);
  await expect.poll(async () => {
    const color = await pixel();
    return color.red > 70 && color.red < 185 && color.blue > 70 && color.blue < 185;
  }).toBe(true);
  await seek(2.1);
  await expect.poll(async () => (await pixel()).blue).toBeGreaterThan(200);
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");
  await page.reload();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
  await page.locator(".editor-timeline-clip-body").first().click();
  await expect(page.getByRole("combobox", { name: "Transition type", exact: true })).toHaveValue("dissolve");
  await expect(page.getByRole("spinbutton", { name: "Transition duration", exact: true })).toHaveValue("0.6");
  await expect(page.getByRole("slider", { name: "Playhead", exact: true })).toHaveAttribute("max", "2.6");
  expect(errors).toEqual([]);
});

test("shrinking an incoming clip repositions the playhead when its overlap clamps", async ({ page }) => {
  await openTestEditor(page);
  await importTestVideos(page);
  for (const index of [0, 1]) {
    await page.locator(".editor-timeline-clip-body").nth(index).click();
    await page.getByRole("spinbutton", { name: "Clip in point", exact: true }).fill("0.2");
    await page.getByRole("spinbutton", { name: "Clip out point", exact: true }).fill("1.8");
  }
  await page.locator(".editor-timeline-clip-body").first().click();
  await page.getByRole("combobox", { name: "Transition type", exact: true }).selectOption("dissolve");
  await page.getByRole("spinbutton", { name: "Transition duration", exact: true }).fill("0.6");
  await page.locator(".editor-timeline-clip-body").last().click();
  await expect(page.getByRole("slider", { name: "Playhead", exact: true })).toHaveValue("1");
  await page.getByRole("spinbutton", { name: "Clip out point", exact: true }).fill("0.4");
  // The 0.2-second incoming clip permits only 0.1 seconds of overlap.
  await expect(page.locator(".editor-transition-region")).toContainText("dissolve · 0.10s");
  await expect(page.getByRole("slider", { name: "Playhead", exact: true })).toHaveAttribute("max", "1.7");
  await expect(page.getByRole("slider", { name: "Playhead", exact: true })).toHaveValue("1.5");
  // Outgoing red remains primary at the new overlap start, at source time 1.7.
  await expect.poll(() => page.locator(".editor-source-video").evaluate((video: HTMLVideoElement) => Math.abs(video.currentTime - 1.7))).toBeLessThan(.02);
});
