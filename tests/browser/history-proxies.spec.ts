import { test, expect, type Page } from "@playwright/test";
import { importTestVideos, openTestEditor } from "./helpers/editor-fixtures";

async function storedMedia(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("namacut-local-editor", 2);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    try {
      const projects = await new Promise<{ assets: { id: string; blob: Blob }[] }[]>((resolve, reject) => {
        const request = db.transaction("projects").objectStore("projects").getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      return Promise.all(projects[0].assets.map(async (asset) => ({ id: asset.id, size: asset.blob.size, digest: [...new Uint8Array(await crypto.subtle.digest("SHA-256", await asset.blob.arrayBuffer()))].map((byte) => byte.toString(16).padStart(2, "0")).join("") })));
    } finally { db.close(); }
  });
}

test("named history versions survive reload and restore the timeline with a safety snapshot", async ({ page }) => {
  await openTestEditor(page); await importTestVideos(page);
  const history = page.locator(".editor-version-history");
  await history.locator("summary").click();
  await page.getByRole("textbox", { name: "Version name", exact: true }).fill("Before removal");
  await page.getByRole("button", { name: "Save version", exact: true }).click();
  await expect(page.getByRole("button", { name: "Restore version Before removal", exact: true })).toBeEnabled();
  await page.locator(".editor-timeline-clip-body").last().click();
  await page.getByRole("button", { name: "Remove from timeline", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(1);
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");
  await page.reload();
  await page.locator(".editor-version-history summary").click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Restore version Before removal", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Restore version Before restore", exact: true })).toBeEnabled();
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");
  await page.reload();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
  await page.locator(".editor-version-history summary").click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete version Before removal", exact: true }).click();
  await expect(page.getByRole("button", { name: "Restore version Before removal", exact: true })).toHaveCount(0);
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
});

test("lightweight previews switch actual playback sources and leave original media intact", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
  await openTestEditor(page); await importTestVideos(page);
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");
  const originals = await storedMedia(page);
  const preview = page.getByLabel("Project video preview", { exact: true });
  await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBe(320);
  await page.locator(".editor-proxy-manager summary").click();
  await page.getByRole("button", { name: "Generate missing previews", exact: true }).click();
  const quality = page.getByRole("combobox", { name: "Preview quality", exact: true });
  await expect(quality).toBeEnabled({ timeout: 45000 });
  await expect(quality).toHaveValue("proxy");
  await expect(page.locator(".editor-proxy-manager summary")).toContainText("2 / 2");
  await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.videoHeight)).toBe(240);
  expect(await storedMedia(page)).toEqual(originals);
  await quality.selectOption("original");
  await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBe(320);
  await quality.selectOption("proxy");
  await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.videoHeight)).toBe(240);
  await page.getByRole("button", { name: "Clear preview cache", exact: true }).click();
  await expect(page.locator(".editor-proxy-manager summary")).toContainText("0 / 2");
  await expect.poll(() => preview.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBe(320);
  expect(await storedMedia(page)).toEqual(originals);
  expect(errors).toEqual([]);
});
