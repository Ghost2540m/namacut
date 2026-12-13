import { test, expect, type Locator, type Page } from "@playwright/test";
import { importTestVideos, openTestEditor } from "./helpers/editor-fixtures";

async function clipOrder(page: Page) {
  return page.locator(".editor-timeline-clip-body").evaluateAll((clips) => clips.map((clip) => clip.getAttribute("aria-label")!.split(",")[0]));
}

async function box(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error("Timeline control has no visible box");
  return bounds;
}

async function setRange(locator: Locator, value: number) {
  await locator.evaluate((element, next) => {
    const input = element as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(next));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

test("timeline clips show a local filmstrip when zoomed in enough", async ({ page }) => {
  await openTestEditor(page); await importTestVideos(page);
  const strips = page.locator(".editor-clip-filmstrip");
  await expect(strips).toHaveCount(2);
  await expect.poll(async () => strips.evaluateAll((items) => items.map((item) => item.getAttribute("data-frame-count")))).toEqual(["6", "6"]);
  await expect.poll(async () => strips.evaluateAll((items) => items.every((item) => item.querySelectorAll("span").length === 6))).toBe(true);
});

test("pointer reorder previews locally, cancels with Escape, and commits one undoable move", async ({ page }) => {
  await openTestEditor(page); await importTestVideos(page);
  const red = page.getByRole("button", { name: /^red\.webm,/ });
  const blue = page.getByRole("button", { name: /^blue\.webm,/ });
  const first = await box(red); const last = await box(blue);
  const start = { x: first.x + first.width / 2, y: first.y + first.height / 2 };
  const end = { x: last.x + last.width * 0.85, y: start.y };
  await page.mouse.move(start.x, start.y); await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await expect.poll(() => clipOrder(page)).toEqual(["blue.webm", "red.webm"]);
  await page.keyboard.press("Escape"); await page.mouse.up();
  await expect.poll(() => clipOrder(page)).toEqual(["red.webm", "blue.webm"]);

  // Cancelling must add no history entry: a single undo removes the import.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => clipOrder(page)).toEqual(["red.webm", "blue.webm"]);

  const again = await box(red); const target = await box(blue);
  await page.mouse.move(again.x + again.width / 2, again.y + again.height / 2); await page.mouse.down();
  await page.mouse.move(target.x + target.width * 0.85, again.y + again.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => clipOrder(page)).toEqual(["blue.webm", "red.webm"]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => clipOrder(page)).toEqual(["red.webm", "blue.webm"]);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => clipOrder(page)).toEqual(["blue.webm", "red.webm"]);
});

test("pointer edge trim obeys the minimum and source bounds and is undoable", async ({ page }) => {
  await openTestEditor(page); await importTestVideos(page);
  await page.getByRole("button", { name: /^red\.webm,/ }).click();
  const outPoint = page.getByRole("spinbutton", { name: "Clip out point", exact: true });
  const originalOut = await outPoint.inputValue();
  await page.getByRole("button", { name: /Magnetic snapping/ }).click();
  const trim = page.getByRole("button", { name: "Trim end red.webm", exact: true });
  const handle = await box(trim);
  const clip = await page.locator(".editor-timeline-clip").first().boundingBox();
  if (!clip) throw new Error("Timeline clip has no visible box");
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
  await page.mouse.move(Math.max(1, clip.x - 12), handle.y + handle.height / 2, { steps: 12 }); await page.mouse.up();
  await expect(outPoint).toHaveValue("0.1");
  await expect(page.getByRole("spinbutton", { name: "Clip in point", exact: true })).toHaveValue("0");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(outPoint).toHaveValue(originalOut);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(outPoint).toHaveValue("0.1");

  const tinyHandle = await box(trim);
  await page.mouse.move(tinyHandle.x + tinyHandle.width / 2, tinyHandle.y + tinyHandle.height / 2); await page.mouse.down();
  await page.mouse.move(1400, tinyHandle.y + tinyHandle.height / 2, { steps: 12 }); await page.mouse.up();
  await expect(outPoint).toHaveValue(originalOut);
});

test("magnetic seeking can be toggled and keyboard seeking can leave a snapped cut", async ({ page }) => {
  await openTestEditor(page); await importTestVideos(page);
  const playhead = page.getByRole("slider", { name: "Playhead", exact: true });
  const toggle = page.getByRole("button", { name: /Magnetic snapping/ });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const cut = await page.locator(".editor-timeline-clip").first().evaluate((clip) => {
    const total = Number(document.querySelector<HTMLInputElement>(".editor-scrubber")!.max);
    return parseFloat((clip as HTMLElement).style.width) / 100 * total;
  });
  const nearCut = cut + 0.02;
  await setRange(playhead, nearCut);
  await expect.poll(async () => Math.abs(Number(await playhead.inputValue()) - cut)).toBeLessThan(0.006);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await setRange(playhead, nearCut);
  await expect.poll(async () => Math.abs(Number(await playhead.inputValue()) - cut)).toBeGreaterThan(0.01);
  await toggle.click();
  await playhead.focus(); await playhead.press("Home"); await playhead.press("ArrowRight");
  await expect(playhead).toHaveValue("0.1");
});
