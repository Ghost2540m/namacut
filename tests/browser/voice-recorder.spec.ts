import { test, expect, type Page } from "@playwright/test";
import { importTestVideos, openTestEditor } from "./helpers/editor-fixtures";

test.use({
  permissions: ["microphone"],
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
  },
});

async function instrumentMicrophone(page: Page) {
  await page.addInitScript(() => {
    const streams: MediaStream[] = [];
    Object.defineProperty(window, "__voiceStreams", { value: streams });
    const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => { const stream = await native(constraints); streams.push(stream); return stream; };
  });
}

async function microphoneTracks(page: Page) {
  return page.evaluate(() => (window as unknown as { __voiceStreams: MediaStream[] }).__voiceStreams.flatMap((stream) => stream.getTracks()).map((track) => track.readyState));
}

async function waitForRecording(page: Page) {
  await expect(page.locator(".editor-voice-recorder")).toHaveAttribute("data-state", "recording");
  await expect.poll(() => page.locator(".editor-voice-clock").innerText()).not.toMatch(/^00:00\.[0-8] /);
}

test("records audible narration alongside preview, pauses, adds the chosen take and restores it", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
  await instrumentMicrophone(page); await openTestEditor(page); await importTestVideos(page);
  await page.getByRole("checkbox", { name: "3-second countdown", exact: true }).uncheck();
  await page.getByRole("button", { name: "Record voiceover", exact: true }).click();
  await waitForRecording(page);
  await expect.poll(() => page.locator(".editor-source-video").evaluate((video: HTMLVideoElement) => !video.paused)).toBe(true);
  expect(await microphoneTracks(page)).toEqual(["live"]);
  await page.getByRole("button", { name: "Pause recording", exact: true }).click();
  await expect(page.locator(".editor-voice-recorder")).toHaveAttribute("data-state", "paused");
  await expect.poll(() => page.locator(".editor-source-video").evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
  await page.getByRole("button", { name: "Resume recording", exact: true }).click();
  await expect(page.locator(".editor-voice-recorder")).toHaveAttribute("data-state", "recording");
  await page.getByRole("button", { name: "Stop recording", exact: true }).click();
  await expect(page.locator(".editor-voice-take")).toHaveCount(1);
  expect(await microphoneTracks(page)).toEqual(["ended"]);
  const output = await page.locator(".editor-voice-take audio").evaluate(async (audio: HTMLAudioElement) => {
    const blob = await (await fetch(audio.src)).blob();
    const context = new AudioContext();
    try {
      const decoded = await context.decodeAudioData(await blob.arrayBuffer());
      let peak = 0; for (const sample of decoded.getChannelData(0)) peak = Math.max(peak, Math.abs(sample));
      return { bytes: blob.size, duration: decoded.duration, peak };
    } finally { await context.close(); }
  });
  expect(output.bytes).toBeGreaterThan(100); expect(output.duration).toBeGreaterThan(.7); expect(output.peak).toBeGreaterThan(.001);
  await page.locator(".editor-voice-take input").fill("گویندگی اول");
  await page.getByRole("button", { name: "Add take to project", exact: true }).click();
  await expect(page.locator(".editor-voice-take")).toHaveCount(0);
  await expect(page.locator(".editor-layer")).toHaveCount(1);
  await expect(page.locator(".editor-layer")).toContainText("گویندگی اول");
  await expect(page.getByRole("combobox", { name: "Audio role: گویندگی اول", exact: true })).toHaveValue("voice");
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");
  await page.reload();
  await expect(page.locator(".editor-layer")).toHaveCount(1);
  await expect(page.locator(".editor-layer")).toContainText("گویندگی اول");
  expect(errors).toEqual([]);
});

test("cancel discards active recording and countdown, releases microphone tracks and keeps prior takes", async ({ page }) => {
  await instrumentMicrophone(page); await openTestEditor(page); await importTestVideos(page);
  const recorder = page.locator(".editor-voice-recorder");
  await page.getByRole("checkbox", { name: "3-second countdown", exact: true }).uncheck();
  await page.getByRole("button", { name: "Record voiceover", exact: true }).click(); await waitForRecording(page);
  await page.getByRole("button", { name: "Stop recording", exact: true }).click();
  await expect(page.locator(".editor-voice-take")).toHaveCount(1);
  await page.getByRole("button", { name: "Record voiceover", exact: true }).click(); await waitForRecording(page);
  await page.getByRole("button", { name: "Cancel recording", exact: true }).click();
  await expect(recorder).toHaveAttribute("data-state", "idle");
  await expect.poll(() => microphoneTracks(page)).toEqual(["ended", "ended"]);
  await expect(page.locator(".editor-voice-take")).toHaveCount(1);
  await page.getByRole("checkbox", { name: "3-second countdown", exact: true }).check();
  await page.getByRole("button", { name: "Record voiceover", exact: true }).click();
  await expect(recorder).toHaveAttribute("data-state", "countdown");
  await page.getByRole("button", { name: "Cancel recording", exact: true }).click();
  await expect.poll(() => microphoneTracks(page)).toEqual(["ended", "ended", "ended"]);
  await expect(page.locator(".editor-voice-take")).toHaveCount(1);
  await page.getByRole("button", { name: "Discard take", exact: true }).click();
  await expect(page.locator(".editor-voice-take")).toHaveCount(0);
  await expect(page.locator(".editor-layer")).toHaveCount(0);
});

test("denied microphone access displays a recoverable error and unlocks the editor", async ({ page }) => {
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Denied", "NotAllowedError")); });
  await openTestEditor(page);
  await page.getByRole("button", { name: "Record voiceover", exact: true }).click();
  await expect(page.locator(".editor-voice-recorder").getByRole("alert")).toContainText("Microphone permission was denied.");
  await expect(page.locator(".editor-voice-recorder")).toHaveAttribute("data-state", "idle");
  await expect(page.getByRole("textbox", { name: "Project name", exact: true })).toBeEnabled();
});
