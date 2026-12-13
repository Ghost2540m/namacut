import { test, expect, type Locator, type Page } from "@playwright/test";
import { openTestEditor, importTestVideos, makeWaveFile } from "./helpers/editor-fixtures";

async function bounds(locator: Locator) { await locator.scrollIntoViewIfNeeded(); const box = await locator.boundingBox(); if (!box) throw new Error("Track control is hidden"); return box; }
async function drag(page: Page, control: Locator, delta: number, cancel = false) {
  const box = await bounds(control), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + delta, y, { steps: 10 });
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
}
async function prepare(page: Page) {
  await openTestEditor(page); await importTestVideos(page);
  await page.locator('input[type="file"][accept^="audio/"]').setInputFiles({ name: "voice.wav", mimeType: "audio/wav", buffer: makeWaveFile(2) });
  await page.getByLabel("SRT subtitle file", { exact: true }).setInputFiles({ name: "tracks.srt", mimeType: "application/x-subrip", buffer: Buffer.from("1\n00:00:00,500 --> 00:00:01,500\nسلام دنیا\n") });
  await page.getByRole("button", { name: "Split words with approximate timing", exact: true }).click();
  const media = page.getByRole("combobox", { name: "Add project media as a layer", exact: true });
  const red = (await media.locator("option").filter({ hasText: "red.webm" }).getAttribute("value"))!; await media.selectOption(red);
  await page.getByRole("button", { name: /Magnetic snapping/ }).click();
}

test("multitrack pointer drafts cancel cleanly, commit once and share keyboard/playhead controls", async ({ page }) => {
  await prepare(page);
  const tracks = page.getByRole("group", { name: "Multitrack timeline", exact: true });
  await expect(tracks.locator(".is-audio")).toHaveCount(1); await expect(tracks.locator(".is-video")).toHaveCount(1); await expect(tracks.locator(".is-caption")).toHaveCount(1);
  const start = page.getByRole("spinbutton", { name: "Layer start voice.wav", exact: true }); await start.fill("0.2");
  const move = tracks.getByRole("button", { name: "Move Audio layer 1: voice.wav", exact: true });
  await drag(page, move, 80, true); await expect(start).toHaveValue("0.2");
  await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect(start).toHaveValue("0");
  await page.getByRole("button", { name: "Redo", exact: true }).click(); await expect(start).toHaveValue("0.2");
  await drag(page, move, 80);
  const moved = Number(await start.inputValue()); expect(moved).toBeGreaterThan(.6); expect(moved).toBeLessThan(.9);
  await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect(start).toHaveValue("0.2");
  await page.getByRole("button", { name: "Redo", exact: true }).click(); expect(Number(await start.inputValue())).toBeCloseTo(moved, 2);
  await move.focus(); await move.press("ArrowRight"); expect(Number(await start.inputValue())).toBeCloseTo(moved + .1, 2);
  const caption = tracks.getByRole("button", { name: "Move Subtitle 1", exact: true }); await caption.focus(); await caption.press("ArrowRight");
  await expect(page.getByRole("spinbutton", { name: "Subtitle 1 start", exact: true })).toHaveValue("0.6");
  await page.locator(".editor-word-timings > summary").click();
  await expect(page.getByRole("spinbutton", { name: "Subtitle 1 word 1 start", exact: true })).toHaveValue("0.6");
  await caption.press("Enter"); await expect(page.getByRole("slider", { name: "Playhead", exact: true })).toHaveValue("0.6");
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser"); await page.reload();
  await expect(page.getByRole("spinbutton", { name: "Subtitle 1 start", exact: true })).toHaveValue("0.6");
  await expect(page.getByRole("spinbutton", { name: "Layer start voice.wav", exact: true })).toHaveValue(String(Number((moved + .1).toFixed(2))));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test("pointer edge trims update layer source bounds and safely clip timed caption words", async ({ page }) => {
  await prepare(page);
  const tracks = page.getByRole("group", { name: "Multitrack timeline", exact: true });
  const end = page.getByRole("spinbutton", { name: "Layer out voice.wav", exact: true });
  await drag(page, tracks.getByRole("button", { name: "Trim end Audio layer 1: voice.wav", exact: true }), -80);
  expect(Number(await end.inputValue())).toBeGreaterThan(1.2); expect(Number(await end.inputValue())).toBeLessThan(1.7);
  await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect(end).toHaveValue("2");
  await drag(page, tracks.getByRole("button", { name: "Trim start Subtitle 1", exact: true }), 100);
  await expect(page.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("دنیا");
  const beginning = Number(await page.getByRole("spinbutton", { name: "Subtitle 1 start", exact: true }).inputValue());
  expect(beginning).toBeGreaterThan(1); expect(beginning).toBeLessThan(1.4);
  await page.locator(".editor-word-timings > summary").click();
  expect(Number(await page.getByRole("spinbutton", { name: "Subtitle 1 word 1 start", exact: true }).inputValue())).toBeCloseTo(beginning, 3);
  await page.getByRole("button", { name: "Undo", exact: true }).click(); await expect(page.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("سلام دنیا");
});
