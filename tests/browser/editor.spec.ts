import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function setRange(locator: Locator, value: number) {
  await locator.evaluate((element, next) => {
    const input = element as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(next));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function openEditor(page: Page) {
  await page.goto("/workspace");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await page.getByRole("textbox", { name: "Project name", exact: true }).waitFor();
}

async function sourceVideos(page: Page) {
  return page.evaluate(async () => {
    const files: { name: string; data: string }[] = [];
    for (const [name, color, frequency] of [["red", "#f00", 440], ["blue", "#00f", 660]] as const) {
      const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
      const context = canvas.getContext("2d")!;
      const stream = canvas.captureStream(30);
      const audio = new AudioContext(); await audio.resume();
      const oscillator = audio.createOscillator(); oscillator.frequency.value = frequency;
      const gain = audio.createGain(); gain.gain.value = 0.1;
      const destination = audio.createMediaStreamDestination();
      oscillator.connect(gain).connect(destination); oscillator.start();
      destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
      let frame = 0;
      function draw() { context.fillStyle = color; context.fillRect(0, 0, 320, 180); frame = requestAnimationFrame(draw); }
      draw();
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8,opus" });
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
      recorder.start(100); await new Promise((resolve) => setTimeout(resolve, 1600)); recorder.stop(); await stopped;
      cancelAnimationFrame(frame); oscillator.stop(); stream.getTracks().forEach((track) => track.stop()); await audio.close();
      const data = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.readAsDataURL(new Blob(chunks, { type: "video/webm" })); });
      files.push({ name: `${name}.webm`, data });
    }
    return files;
  });
}

function waveFile(seconds = 1) {
  const rate = 24000;
  const samples = rate * seconds;
  const data = Buffer.alloc(44 + samples * 2);
  data.write("RIFF", 0); data.writeUInt32LE(data.length - 8, 4); data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write("data", 36); data.writeUInt32LE(data.length - 44, 40);
  for (let index = 0; index < samples; index++) data.writeInt16LE(Math.round(Math.sin(index * 2 * Math.PI * 880 / rate) * 5000), 44 + index * 2);
  return data;
}

test("edits layers and color, exports a real video, and restores independent project backups", async ({ page }, testInfo) => {
  const runtimeErrors: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  await openEditor(page);
  const sources = await sourceVideos(page);
  await page.locator('input[type="file"][accept^="video/"]').setInputFiles(sources.map((source) => ({ name: source.name, mimeType: "video/webm", buffer: Buffer.from(source.data, "base64") })));
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
  await page.getByRole("textbox", { name: "Project name", exact: true }).fill("Film A");
  await setRange(page.getByRole("slider", { name: "Playhead", exact: true }), 0.6);
  await page.getByRole("button", { name: "Split", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(3);
  await page.getByRole("textbox", { name: "Title text", exact: true }).fill("A real title / قصه");
  await setRange(page.getByRole("slider", { name: "Saturation", exact: true }), 0);
  await page.getByRole("combobox", { name: "Add project media as a layer", exact: true }).selectOption({ label: "▣ blue.webm" });
  await page.locator('input[type="file"][accept^="audio/"]').setInputFiles({ name: "voice.wav", mimeType: "audio/wav", buffer: waveFile() });
  await expect(page.locator(".editor-layer")).toHaveCount(2);
  await page.getByRole("button", { name: "Go to start", exact: true }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible({ timeout: 15000 });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Project name", exact: true })).toHaveValue("Film A");
  await expect(page.locator(".editor-layer")).toHaveCount(2);
  await page.getByRole("button", { name: "Export video", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByText("Export cancelled. Your project is intact.", { exact: true })).toBeVisible();
  const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
  await page.getByRole("button", { name: "Export video", exact: true }).click();
  const download = await downloadPromise;
  const output = testInfo.outputPath("film.webm"); await download.saveAs(output);
  const outputBytes = await readFile(output);
  expect([...outputBytes.subarray(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  const audio = await page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
    const context = new AudioContext(); const decoded = await context.decodeAudioData(bytes.buffer);
    let peak = 0; for (const sample of decoded.getChannelData(0)) peak = Math.max(peak, Math.abs(sample));
    const result = { duration: decoded.duration, peak }; await context.close(); return result;
  }, outputBytes.toString("base64"));
  expect(audio.duration).toBeGreaterThan(2); expect(audio.peak).toBeGreaterThan(0.01);
  await page.getByRole("button", { name: "Projects & backups", exact: true }).click();
  const library = page.getByRole("dialog"); await expect(library).toBeVisible();
  const archivePromise = page.waitForEvent("download");
  await library.getByRole("button", { name: /Backup/ }).first().click();
  const archive = await archivePromise; const backupPath = testInfo.outputPath("film.namacut"); await archive.saveAs(backupPath);
  await library.getByRole("button", { name: "New project", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(0);
  await page.getByRole("textbox", { name: "Project name", exact: true }).fill("Film B");
  await page.getByRole("button", { name: "Projects & backups", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("Film A", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Film B", { exact: true })).toBeVisible();
  await page.getByRole("dialog").locator('input[type="file"]').setInputFiles(backupPath);
  await expect(page.getByRole("textbox", { name: "Project name", exact: true })).toHaveValue("Film A");
  await expect(page.locator(".editor-layer")).toHaveCount(2);
  await page.getByRole("button", { name: "Cloud backups", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Cloud backups are not configured yet.");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Save cloud backup", exact: true })).toBeDisabled();
  expect(runtimeErrors).toEqual([]);
});

test("creates one initial project and stops layer audio when the last base clip is removed", async ({ page }) => {
  await openEditor(page);
  await page.getByRole("button", { name: "Projects & backups", exact: true }).click();
  await expect(page.getByRole("dialog").locator(".project-library-item")).toHaveCount(1);
  await page.getByRole("button", { name: "Close project library", exact: true }).click();
  const [source] = await sourceVideos(page);
  await page.locator('input[type="file"][accept^="video/"]').setInputFiles({ name: source.name, mimeType: "video/webm", buffer: Buffer.from(source.data, "base64") });
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(1);
  await page.locator('input[type="file"][accept^="audio/"]').setInputFiles({ name: "long-voice.wav", mimeType: "audio/wav", buffer: waveFile(5) });
  await expect(page.locator(".editor-layer")).toHaveCount(1);
  const layer = page.locator('video[aria-hidden="true"]');
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => layer.evaluate((video: HTMLVideoElement) => !video.paused)).toBe(true);
  await page.getByRole("button", { name: "Remove from timeline", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(0);
  await expect.poll(() => layer.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
});

test("public notices load and the editor gives phones a desktop requirement", async ({ page, browser }) => {
  for (const route of ["/", "/about", "/blog", "/privacy", "/terms", "/login?verified=0"]) {
    const response = await page.goto(route); expect(response?.status(), route).toBe(200);
  }
  await page.getByText(/نامعتبر یا منقضی/).waitFor();
  const phoneContext = await browser.newContext({ viewport: { width: 375, height: 812 }, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1" });
  const phone = await phoneContext.newPage();
  await phone.goto(new URL("/workspace", page.url()).href);
  await expect(phone.getByRole("heading", { name: /بزرگ/ })).toBeVisible();
  await expect(phone.locator('input[type="file"]')).toHaveCount(0);
  await phoneContext.close();
});
