import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { importTestVideos, openTestEditor } from "./helpers/editor-fixtures";

async function setRange(page: Page, label: string, value: number) {
  await page.getByRole("slider", { name: label, exact: true }).evaluate((element, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, String(value));
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

async function previewPixel(page: Page) {
  return page.locator("canvas[role=img]").evaluate((element: HTMLCanvasElement) => {
    return [...element.getContext("2d")!.getImageData(Math.floor(element.width * .8), Math.floor(element.height * .5), 1, 1).data].slice(0, 3);
  });
}

test("reframes output, compares original picture, and burns subtitles and branding into square video", async ({ page }, testInfo) => {
  const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
  await openTestEditor(page); await importTestVideos(page);
  const layout = await page.locator(".editor-panels").boundingBox();
  expect(layout!.height).toBeLessThanOrEqual(820);
  const wave = page.locator(".editor-clip-waveform svg").first(); await expect(wave).toBeVisible();
  const waveformBox = await wave.boundingBox(), wrapperBox = await page.locator(".editor-clip-waveform").first().boundingBox();
  expect(waveformBox!.y + waveformBox!.height).toBeLessThanOrEqual(wrapperBox!.y + wrapperBox!.height + 1);
  await page.locator(".editor-timeline-clip-body").first().click();
  await page.getByRole("combobox", { name: "Output aspect ratio", exact: true }).selectOption("1:1");
  await page.getByRole("combobox", { name: "Picture fit", exact: true }).selectOption("cover");
  await setRange(page, "Saturation", 0);
  await expect.poll(async () => { const p = await previewPixel(page); return p[0] > 25 && Math.abs(p[0] - p[2]) < 5; }).toBe(true);
  const compare = page.getByRole("button", { name: "Hold: original picture", exact: true });
  await compare.focus(); await page.keyboard.down("Space");
  await expect(compare).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => { const p = await previewPixel(page); return p[0] > 180 && p[2] < 30; }).toBe(true);
  await page.keyboard.up("Space"); await expect(compare).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => { const p = await previewPixel(page); return Math.abs(p[0] - p[2]) < 5; }).toBe(true);
  await page.getByRole("checkbox", { name: "Show text safe area", exact: true }).check();
  await expect(page.locator(".editor-safe-guide")).toBeVisible();
  const logo = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 32; c.height = 32; const ctx = c.getContext("2d")!; ctx.fillStyle = "#00ff00"; ctx.fillRect(0, 0, 32, 32); return c.toDataURL("image/png").split(",")[1]; });
  await page.getByLabel("Logo image file", { exact: true }).setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from(logo, "base64") });
  await expect(page.getByRole("img", { name: "Project logo", exact: true })).toBeVisible();
  await setRange(page, "Logo horizontal position", .1); await setRange(page, "Logo vertical position", .1); await setRange(page, "Logo size", .2);
  await page.getByLabel("SRT subtitle file", { exact: true }).setInputFiles({ name: "test.srt", mimeType: "application/x-subrip", buffer: Buffer.from("1\n00:00:00,000 --> 00:00:04,000\nNAMACUT\n") });
  await page.getByLabel("Subtitle color", { exact: true }).fill("#ffff00");
  await setRange(page, "Subtitle size", .07);
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Output aspect ratio", exact: true })).toHaveValue("1:1");
  await expect(page.getByRole("img", { name: "Project logo", exact: true })).toBeVisible();
  const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
  await page.getByRole("button", { name: "Export video", exact: true }).click();
  const download = await downloadPromise; const file = testInfo.outputPath("square.webm"); await download.saveAs(file);
  const result = await page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const video = document.createElement("video"); video.muted = true;
    const url = URL.createObjectURL(new Blob([bytes], { type: "video/webm" }));
    try {
      await new Promise<void>((resolve, reject) => { video.onloadeddata = () => resolve(); video.onerror = () => reject(new Error("Export cannot decode")); video.src = url; });
      await new Promise<void>((resolve) => { video.onseeked = () => resolve(); video.currentTime = .7; });
      const canvas = document.createElement("canvas"); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      const context = canvas.getContext("2d")!; context.drawImage(video, 0, 0);
      const pixel = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3);
      const pixels = context.getImageData(0, canvas.height * .7, canvas.width, Math.floor(canvas.height * .3)).data;
      let yellow = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 160 && pixels[i + 1] > 160 && pixels[i + 2] < 90) yellow++;
      return { width: video.videoWidth, height: video.videoHeight, grade: pixel(600, 150), logo: pixel(100, 100), yellow };
    } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
  }, (await readFile(file)).toString("base64"));
  expect(result.width).toBe(720); expect(result.height).toBe(720);
  expect(Math.abs(result.grade[0] - result.grade[2])).toBeLessThan(12);
  expect(result.logo[1]).toBeGreaterThan(180); expect(result.logo[0]).toBeLessThan(40);
  expect(result.yellow).toBeGreaterThan(100); expect(errors).toEqual([]);
});

test("backs up before cleaning unused media and Undo restores the removed sources", async ({ page }, testInfo) => {
  await openTestEditor(page); await importTestVideos(page);
  await page.locator(".editor-timeline-clip-body").last().click();
  await page.getByRole("button", { name: "Remove from timeline", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(1);
  await expect(page.locator(".studio-unused").first()).toContainText("blue.webm");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Back up before cleanup", exact: true }).click();
  const download = await downloadPromise; const file = testInfo.outputPath("before-cleanup.namacut"); await download.saveAs(file);
  expect((await readFile(file)).subarray(0, 7).toString()).toBe("NAMACUT");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Remove unused media", exact: true }).click();
  await expect(page.locator(".editor-asset")).toHaveCount(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".editor-asset")).toHaveCount(2);
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(1);
});
