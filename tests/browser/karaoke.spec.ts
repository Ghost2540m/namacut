import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openTestEditor, importTestVideos } from "./helpers/editor-fixtures";

async function seek(page: Page, time: number) {
  await page.getByRole("slider", { name: "Playhead", exact: true }).evaluate((element, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, String(value));
    element.dispatchEvent(new Event("input", { bubbles: true })); element.dispatchEvent(new Event("change", { bubbles: true }));
  }, time);
}

async function previewColors(page: Page) {
  return page.locator(".editor-preview-stage canvas").evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext("2d")!.getImageData(0, Math.floor(canvas.height * .6), canvas.width, Math.floor(canvas.height * .4)).data;
    let green = 0, cyan = 0;
    for (let at = 0; at < data.length; at += 4) { if (data[at] < 100 && data[at + 1] > 180 && data[at + 2] < 100) green++; if (data[at] < 100 && data[at + 1] > 90 && data[at + 2] > 190) cyan++; }
    return { green, cyan };
  });
}

test("Persian timed words edit and persist, change highlight with the playhead and burn into export", async ({ page }, testInfo) => {
  await openTestEditor(page); await importTestVideos(page);
  await page.getByLabel("SRT subtitle file", { exact: true }).setInputFiles({ name: "words.srt", mimeType: "application/x-subrip", buffer: Buffer.from("1\n00:00:00,000 --> 00:00:02,000\nسلام دنیا\n") });
  await page.getByRole("checkbox", { name: "Word highlighting", exact: true }).check();
  await page.getByLabel("Word highlight color", { exact: true }).fill("#00aaff");
  const cue = page.getByRole("form", { name: "Subtitle 1", exact: true });
  await cue.getByRole("button", { name: "Split words with approximate timing", exact: true }).click();
  await cue.locator(".editor-word-timings > summary").click();
  await expect(cue.getByRole("spinbutton", { name: "Subtitle 1 word 1 start", exact: true })).toHaveValue("0");
  await expect(cue.getByRole("spinbutton", { name: "Subtitle 1 word 2 start", exact: true })).toHaveValue("1");
  await cue.getByRole("textbox", { name: "Subtitle 1 word 1 text", exact: true }).fill("درود");
  await cue.getByRole("spinbutton", { name: "Subtitle 1 word 1 end", exact: true }).fill("0.85");
  await cue.getByLabel("Subtitle 1 word 1 emphasis color", { exact: true }).fill("#00ff00");
  await cue.getByRole("button", { name: "Save word 1", exact: true }).click();
  await expect(cue.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("درود دنیا");
  await seek(page, .4); await expect.poll(async () => (await previewColors(page)).green).toBeGreaterThan(20);
  await seek(page, 1.4); await expect.poll(async () => (await previewColors(page)).cyan).toBeGreaterThan(20);
  await expect.poll(async () => (await previewColors(page)).green).toBeLessThan(5);
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Word highlighting", exact: true })).toBeChecked();
  await page.locator(".editor-word-timings > summary").click();
  await expect(page.getByRole("spinbutton", { name: "Subtitle 1 word 1 end", exact: true })).toHaveValue("0.85");
  await expect(page.getByLabel("Subtitle 1 word 1 emphasis color", { exact: true })).toHaveValue("#00ff00");
  const downloading = page.waitForEvent("download", { timeout: 60000 });
  await page.getByRole("button", { name: "Export video", exact: true }).click();
  const download = await downloading, file = testInfo.outputPath("karaoke.webm"); await download.saveAs(file);
  const bytes = (await readFile(file)).toString("base64");
  const frames = await page.evaluate(async (bytes) => {
    const blob = new Blob([Uint8Array.from(atob(bytes), (letter) => letter.charCodeAt(0))], { type: "video/webm" });
    const url = URL.createObjectURL(blob), video = document.createElement("video"); video.muted = true;
    try {
      await new Promise<void>((resolve, reject) => { video.onloadeddata = () => resolve(); video.onerror = () => reject(new Error("Cannot decode karaoke export")); video.src = url; });
      const canvas = document.createElement("canvas"); canvas.width = video.videoWidth; canvas.height = video.videoHeight; const context = canvas.getContext("2d")!;
      const result = [];
      for (const time of [.4, 1.4]) {
        await new Promise<void>((resolve, reject) => { const timer = setTimeout(() => reject(new Error("Karaoke frame seek timeout")), 10000); video.onseeked = () => { clearTimeout(timer); resolve(); }; video.currentTime = time; });
        context.drawImage(video, 0, 0);
        const data = context.getImageData(0, Math.floor(canvas.height * .6), canvas.width, Math.floor(canvas.height * .4)).data;
        let green = 0, cyan = 0;
        for (let at = 0; at < data.length; at += 4) { if (data[at] < 100 && data[at + 1] > 180 && data[at + 2] < 100) green++; if (data[at] < 100 && data[at + 1] > 90 && data[at + 2] > 190) cyan++; }
        result.push({ green, cyan });
      }
      return result;
    } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
  }, bytes);
  expect(frames[0].green).toBeGreaterThan(20); expect(frames[1].cyan).toBeGreaterThan(20); expect(frames[1].green).toBeLessThan(10);
});
