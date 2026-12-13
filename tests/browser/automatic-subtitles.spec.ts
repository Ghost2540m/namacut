import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { openTestEditor, importTestVideos } from "./helpers/editor-fixtures";

declare global {
  interface Window { __transcriptionWorkerTerminations: number; __transcriptionLanguage?: string; }
}

// These deterministic cases exercise real source decoding and UI state, while
// simulating only the expensive model worker. The opt-in case below uses Whisper.
async function simulateModel(page: Page, complete: boolean) {
  await page.addInitScript(({ complete }) => {
    const NativeWorker = window.Worker;
    window.__transcriptionWorkerTerminations = 0;
    class ModelWorker extends EventTarget {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      onmessageerror: ((event: MessageEvent) => void) | null = null;
      private stopped = false;
      constructor(url: string | URL, options?: WorkerOptions) {
        super();
        if (options?.name !== "namacut-local-subtitles") return new NativeWorker(url, options) as unknown as ModelWorker;
      }
      postMessage(value: { language: string }) {
        window.__transcriptionLanguage = value.language;
        setTimeout(() => { if (!this.stopped) this.onmessage?.(new MessageEvent("message", { data: { status: "loading", progress: .5 } })); }, 20);
        if (complete) setTimeout(() => { if (!this.stopped) this.onmessage?.(new MessageEvent("message", { data: { status: "complete", chunks: [{ text: "سلام آزمایشی", timestamp: [.1, .4] }] } })); }, 150);
      }
      terminate() { if (!this.stopped) window.__transcriptionWorkerTerminations++; this.stopped = true; }
    }
    window.Worker = ModelWorker as unknown as typeof Worker;
  }, { complete });
}

async function existingCaption(page: Page) {
  await page.getByLabel("SRT subtitle file", { exact: true }).setInputFiles({ name: "original.srt", mimeType: "application/x-subrip", buffer: Buffer.from("1\n00:00:00,000 --> 00:00:00,500\nExisting subtitle\n") });
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(1);
}

test("local transcription is idle until requested, maps timestamps and requires applying a reviewed draft", async ({ page }) => {
  await simulateModel(page, true);
  const modelRequests: string[] = [];
  page.on("request", (request) => { if (/huggingface|cdn\.jsdelivr/.test(request.url())) modelRequests.push(request.url()); });
  await openTestEditor(page);
  await expect(page.getByRole("button", { name: "Generate local subtitles", exact: true })).toBeDisabled();
  expect(modelRequests).toEqual([]);
  await importTestVideos(page); await existingCaption(page);
  await page.getByRole("combobox", { name: "Automatic subtitle source", exact: true }).selectOption({ label: "Clip 2: blue.webm" });
  await page.getByRole("spinbutton", { name: "Transcription range start", exact: true }).fill("0.2");
  await page.getByRole("spinbutton", { name: "Transcription range end", exact: true }).fill("0.8");
  await page.getByRole("button", { name: "Generate local subtitles", exact: true }).click();
  await expect(page.locator(".editor-auto-draft")).toContainText("سلام آزمایشی");
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(1);
  expect(await page.evaluate(() => window.__transcriptionLanguage)).toBe("fa");
  expect(await page.evaluate(() => window.__transcriptionWorkerTerminations)).toBe(1);
  await page.getByRole("button", { name: "Append draft subtitles", exact: true }).click();
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("Existing subtitle");
  await expect(page.getByRole("textbox", { name: "Subtitle 2 text", exact: true })).toHaveValue("سلام آزمایشی");
  const start = Number(await page.getByRole("spinbutton", { name: "Subtitle 2 start", exact: true }).inputValue());
  expect(start).toBeGreaterThan(2.2); expect(start).toBeLessThan(2.6);
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");
  await page.reload(); await expect(page.locator(".editor-subtitle-row")).toHaveCount(2);
  expect(modelRequests).toEqual([]);
});

test("cancelling local transcription terminates its worker and preserves existing captions", async ({ page }) => {
  await simulateModel(page, false);
  await openTestEditor(page); await importTestVideos(page); await existingCaption(page);
  await page.getByRole("button", { name: "Generate local subtitles", exact: true }).click();
  await expect(page.locator(".editor-auto-progress")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__transcriptionLanguage)).toBe("fa");
  await page.getByRole("button", { name: "Cancel transcription", exact: true }).click();
  await expect(page.locator(".editor-auto-content")).toContainText("Transcription cancelled.");
  expect(await page.evaluate(() => window.__transcriptionWorkerTerminations)).toBe(1);
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("Existing subtitle");
  await expect(page.getByRole("button", { name: "Generate local subtitles", exact: true })).toBeEnabled();
});

test("the real transcription worker starts and handles model unavailability without changing captions", async ({ page }) => {
  const modelRequests: string[] = [];
  await page.context().route(/^https:\/\/(?:huggingface\.co|cdn\.jsdelivr\.net)\//, async (route) => {
    modelRequests.push(route.request().url());
    await route.fulfill({ status: 503, contentType: "text/plain", body: "Model unavailable in offline test" });
  });
  await openTestEditor(page); await importTestVideos(page); await existingCaption(page);
  expect(modelRequests).toEqual([]);
  await page.getByRole("button", { name: "Generate local subtitles", exact: true }).click();
  await expect(page.locator(".editor-auto-error")).toContainText("The model could not load or run.", { timeout: 60000 });
  expect(modelRequests.length).toBeGreaterThan(0);
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("Existing subtitle");
  await expect(page.getByRole("button", { name: "Generate local subtitles", exact: true })).toBeEnabled();
});

test("real multilingual Whisper inference returns timestamped speech from an explicit audio fixture", async ({ page }) => {
  test.skip(!process.env.NAMACUT_REAL_ASR_AUDIO, "Opt in with NAMACUT_REAL_ASR_AUDIO to download the real model and transcribe a speech fixture.");
  test.setTimeout(10 * 60 * 1000);
  await openTestEditor(page);
  const file = process.env.NAMACUT_REAL_ASR_AUDIO!;
  await page.locator('input[type="file"][accept^="audio/"]').setInputFiles({ name: path.basename(file), mimeType: "audio/wav", buffer: await readFile(file) });
  await expect(page.locator(".editor-layer")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Spoken language", exact: true }).selectOption(process.env.NAMACUT_REAL_ASR_LANGUAGE === "fa" ? "fa" : "en");
  await page.getByRole("button", { name: "Generate local subtitles", exact: true }).click();
  await expect(page.locator(".editor-auto-draft")).toBeVisible({ timeout: 8 * 60 * 1000 });
  const transcript = await page.locator(".editor-auto-draft ol").innerText();
  if (process.env.NAMACUT_REAL_ASR_EXPECT) expect(transcript.toLowerCase()).toContain(process.env.NAMACUT_REAL_ASR_EXPECT.toLowerCase());
  else expect(transcript.replace(/[\d.\s–s]/g, "").length).toBeGreaterThan(4);
  await page.getByRole("button", { name: "Append draft subtitles", exact: true }).click();
  await expect(page.locator(".editor-subtitle-row").first()).toBeVisible();
  expect(Number(await page.getByRole("spinbutton", { name: "Subtitle 1 end", exact: true }).inputValue())).toBeGreaterThan(0);
});
