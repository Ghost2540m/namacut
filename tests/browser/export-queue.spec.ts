import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openTestEditor, importTestVideos } from "./helpers/editor-fixtures";

declare global {
  interface Window { __queueRevokedUrls: string[]; }
}

async function outputMetadata(page: Page, url: string) {
  return page.evaluate(async (url) => {
    const blob = await fetch(url).then((response) => response.blob());
    const video = document.createElement("video");
    video.preload = "metadata"; video.muted = true;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Output metadata timed out")), 10000);
        video.onloadedmetadata = () => { clearTimeout(timer); resolve(); };
        video.onerror = () => { clearTimeout(timer); reject(new Error("Could not decode queued output")); };
        video.src = url;
      });
      return { width: video.videoWidth, height: video.videoHeight, size: blob.size, header: [...new Uint8Array(await blob.slice(0, 4).arrayBuffer())] };
    } finally { video.removeAttribute("src"); video.load(); }
  }, url);
}

test("queued versions capture edits, render separate crops sequentially and retain downloadable files until cleanup", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    window.__queueRevokedUrls = [];
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url) => { window.__queueRevokedUrls.push(url); revoke(url); };
  });
  await openTestEditor(page); await importTestVideos(page);
  await page.getByRole("textbox", { name: "Project name", exact: true }).fill("Queue snapshots");
  const queue = page.locator(".editor-export-queue");
  await queue.getByRole("combobox", { name: "Version aspect ratio", exact: true }).selectOption("1:1");
  await queue.getByRole("combobox", { name: "Version picture fit", exact: true }).selectOption("cover");
  await queue.getByRole("checkbox", { name: "Separate crop for this version's main clips", exact: true }).check();
  const horizontal = queue.getByRole("slider", { name: "Version horizontal position", exact: true });
  await horizontal.press("Home"); await horizontal.press("ArrowRight");
  await queue.getByRole("button", { name: "Add version to queue", exact: true }).click();
  await queue.getByRole("combobox", { name: "Version aspect ratio", exact: true }).selectOption("9:16");
  await horizontal.press("End"); await horizontal.press("ArrowLeft");
  await queue.getByRole("button", { name: "Add version to queue", exact: true }).click();
  const jobs = queue.locator(".editor-export-job");
  await expect(jobs).toHaveCount(2);
  await expect(jobs.nth(0)).toContainText("x=0.01");
  await expect(jobs.nth(1)).toContainText("x=0.99");
  await page.getByRole("textbox", { name: "Project name", exact: true }).fill("Changed afterwards");
  await expect(jobs.nth(0)).toContainText("Queue snapshots");
  await expect(page.getByRole("combobox", { name: "Output aspect ratio", exact: true })).toHaveValue("source");
  await queue.getByRole("button", { name: "Start export queue", exact: true }).click();
  await expect(jobs.nth(0)).toHaveAttribute("data-state", "rendering");
  await expect(jobs.nth(1)).toHaveAttribute("data-state", "queued");
  await expect(jobs.nth(0)).toHaveAttribute("data-state", "complete", { timeout: 45000 });
  await expect(jobs.nth(1)).toHaveAttribute("data-state", "complete", { timeout: 45000 });
  const squareUrl = (await jobs.nth(0).getByRole("link", { name: "Download version 1", exact: true }).getAttribute("href"))!;
  const portraitUrl = (await jobs.nth(1).getByRole("link", { name: "Download version 2", exact: true }).getAttribute("href"))!;
  const square = await outputMetadata(page, squareUrl);
  const portrait = await outputMetadata(page, portraitUrl);
  expect(square).toMatchObject({ width: 720, height: 720, header: [0x1a, 0x45, 0xdf, 0xa3] });
  expect(portrait).toMatchObject({ width: 720, height: 1280, header: [0x1a, 0x45, 0xdf, 0xa3] });
  expect(square.size).toBeGreaterThan(1000); expect(portrait.size).toBeGreaterThan(1000);
  const downloaded = page.waitForEvent("download");
  await jobs.nth(0).getByRole("link", { name: "Download version 1", exact: true }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("Queue snapshots-1x1-720p-1.webm");
  const file = testInfo.outputPath("queued-square.webm"); await download.saveAs(file);
  expect((await readFile(file)).length).toBe(square.size);
  expect(await page.evaluate((url) => window.__queueRevokedUrls.includes(url), squareUrl)).toBe(false);
  expect(await page.evaluate((url) => window.__queueRevokedUrls.includes(url), portraitUrl)).toBe(false);
  await jobs.nth(0).getByRole("button", { name: "Remove version 1", exact: true }).click();
  await expect(jobs).toHaveCount(1);
  expect(await page.evaluate((url) => window.__queueRevokedUrls.includes(url), squareUrl)).toBe(true);
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(0);
  await expect(page.locator(".editor-export-job")).toHaveCount(0);
  expect(await page.evaluate((url) => window.__queueRevokedUrls.includes(url), portraitUrl)).toBe(true);
});

test("social destination buttons queue independent ready-to-publish versions without changing project settings", async ({ page }) => {
  await openTestEditor(page); await importTestVideos(page);
  const queue = page.locator(".editor-export-queue");
  const currentAspect = page.getByRole("combobox", { name: "Output aspect ratio", exact: true });
  await expect(currentAspect).toHaveValue("source");
  for (const name of ["Instagram Reels", "Stories", "YouTube", "Podcast video"]) {
    await queue.getByRole("button", { name: new RegExp(name) }).click();
  }
  const jobs = queue.locator(".editor-export-job");
  await expect(jobs).toHaveCount(4);
  await expect(jobs.nth(0)).toContainText("9:16");
  await expect(jobs.nth(1)).toContainText("9:16");
  await expect(jobs.nth(2)).toContainText("16:9");
  await expect(jobs.nth(3)).toContainText("16:9");
  for (const job of await jobs.all()) await expect(job).toContainText("1080p");
  await expect(currentAspect).toHaveValue("source");
  await expect(queue.getByRole("button", { name: "Add version to queue", exact: true })).toBeEnabled();
});

test("cancelling a waiting or running version preserves later queued versions", async ({ page }) => {
  await openTestEditor(page); await importTestVideos(page);
  const queue = page.locator(".editor-export-queue");
  for (const aspect of ["16:9", "1:1", "9:16"]) {
    await queue.getByRole("combobox", { name: "Version aspect ratio", exact: true }).selectOption(aspect);
    await queue.getByRole("button", { name: "Add version to queue", exact: true }).click();
  }
  const jobs = queue.locator(".editor-export-job");
  await queue.getByRole("button", { name: "Cancel version 2", exact: true }).click();
  await expect(jobs.nth(1)).toHaveAttribute("data-state", "cancelled");
  await queue.getByRole("button", { name: "Start export queue", exact: true }).click();
  await expect(jobs.nth(0)).toHaveAttribute("data-state", "rendering");
  await expect(jobs.nth(2)).toHaveAttribute("data-state", "queued");
  await queue.getByRole("button", { name: "Cancel version 1", exact: true }).click();
  await expect(jobs.nth(0)).toHaveAttribute("data-state", "cancelled");
  await expect(jobs.nth(2)).toHaveAttribute("data-state", "complete", { timeout: 45000 });
  await expect(jobs.nth(0).getByRole("link")).toHaveCount(0);
  await expect(jobs.nth(1).getByRole("link")).toHaveCount(0);
  await expect(jobs.nth(2).getByRole("link", { name: "Download version 3", exact: true })).toBeVisible();
  await expect(queue.getByRole("button", { name: "Start export queue", exact: true })).toBeDisabled();
  await expect(page.getByRole("textbox", { name: "Project name", exact: true })).toBeEnabled();
});
