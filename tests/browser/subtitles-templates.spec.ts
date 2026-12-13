import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openTestEditor, importTestVideos } from "./helpers/editor-fixtures";

async function saved(page: Page) {
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");
}

test("imports, edits and downloads Persian SRT; malformed input preserves saved cues", async ({ page }, testInfo) => {
  await openTestEditor(page);
  await importTestVideos(page);
  const input = page.locator('input[type="file"][accept^=".srt"]');
  const original = "1\r\n00:00:00,100 --> 00:00:00,900\r\nسلام دنیا\r\nیک قصه\r\n\r\n2\r\n00:00:01,000 --> 00:00:02,000\r\nA second subtitle\r\n";
  await input.setInputFiles({ name: "captions.srt", mimeType: "application/x-subrip", buffer: Buffer.from(original, "utf8") });
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(2);
  const first = page.getByRole("form", { name: "Subtitle 1", exact: true });
  await expect(first.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("سلام دنیا\nیک قصه");
  await first.getByRole("textbox", { name: "Subtitle 1 text", exact: true }).fill("نماکات؛ قصهٔ من\nA new line");
  await first.getByRole("spinbutton", { name: "Subtitle 1 end", exact: true }).fill("0.95");
  await first.getByRole("button", { name: "Save this subtitle", exact: true }).click();
  await page.getByRole("combobox", { name: "Subtitle font", exact: true }).selectOption("Georgia");
  await page.getByRole("button", { name: "Add at playhead", exact: true }).click();
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(3);
  await page.getByRole("button", { name: "Delete Subtitle 3", exact: true }).click();
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(2);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SRT", exact: true }).click();
  const download = await downloadPromise;
  const output = testInfo.outputPath("edited.srt"); await download.saveAs(output);
  const content = await readFile(output, "utf8");
  expect(content).toContain("00:00:00,100 --> 00:00:00,950");
  expect(content).toContain("نماکات؛ قصهٔ من\r\nA new line");
  await saved(page);
  await page.reload();
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("نماکات؛ قصهٔ من\nA new line");
  await expect(page.getByRole("combobox", { name: "Subtitle font", exact: true })).toHaveValue("Georgia");
  await page.locator('input[type="file"][accept^=".srt"]').setInputFiles({ name: "broken.srt", mimeType: "application/x-subrip", buffer: Buffer.from("1\n00:00:02,000 --> 00:00:01,000\nBroken") });
  await expect(page.locator(".editor-subtitles").getByRole("alert")).toContainText("Invalid SRT");
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("نماکات؛ قصهٔ من\nA new line");
});

test("personal templates persist, apply to future imports, and delete without changing the project", async ({ page }) => {
  await openTestEditor(page);
  await page.getByRole("button", { name: "Product", exact: true }).click();
  await page.getByRole("textbox", { name: "Template opening title", exact: true }).fill("قالب آموزشی من");
  await page.getByRole("combobox", { name: "Template title font", exact: true }).selectOption("Georgia");
  await page.getByRole("textbox", { name: "Personal template name", exact: true }).fill("My tutorial brand");
  await page.getByRole("button", { name: "Save template", exact: true }).click();
  await expect(page.locator(".editor-personal-templates li")).toHaveCount(1);
  await page.getByRole("button", { name: "Education", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Template opening title", exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Apply template My tutorial brand", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Template opening title", exact: true })).toHaveValue("قالب آموزشی من");
  await expect(page.getByRole("combobox", { name: "Template title font", exact: true })).toHaveValue("Georgia");
  await saved(page);
  await page.reload();
  await expect(page.locator(".editor-personal-templates li")).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Template opening title", exact: true })).toHaveValue("قالب آموزشی من");
  await importTestVideos(page);
  await expect(page.getByRole("textbox", { name: "Title text", exact: true })).toHaveValue("قالب آموزشی من");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete template My tutorial brand", exact: true }).click();
  await expect(page.locator(".editor-personal-templates li")).toHaveCount(0);
  await saved(page);
  await page.reload();
  await expect(page.locator(".editor-personal-templates li")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Title text", exact: true })).toHaveValue("قالب آموزشی من");
});

test("logo import paints the preview, survives refresh, and supports undo after removal", async ({ page }) => {
  await openTestEditor(page);
  await importTestVideos(page);
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 64; canvas.height = 64;
    const context = canvas.getContext("2d")!; context.fillStyle = "#00ff00"; context.fillRect(0, 0, 64, 64);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.getByLabel("Logo image file", { exact: true }).setInputFiles({ name: "brand.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") });
  await expect(page.getByRole("img", { name: "Project logo", exact: true })).toBeVisible();
  const pixel = () => page.locator(".editor-preview-stage canvas").evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext("2d")!.getImageData(Math.round(canvas.width * 0.06), Math.round(canvas.height * 0.06), 1, 1).data].slice(0, 3));
  await expect.poll(pixel).toEqual([0, 255, 0]);
  await saved(page);
  await page.reload();
  await expect(page.getByRole("img", { name: "Project logo", exact: true })).toBeVisible();
  await expect.poll(pixel).toEqual([0, 255, 0]);
  await page.getByRole("button", { name: "Remove logo", exact: true }).click();
  await expect(page.getByRole("img", { name: "Project logo", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("img", { name: "Project logo", exact: true })).toBeVisible();
  await expect.poll(pixel).toEqual([0, 255, 0]);
});
