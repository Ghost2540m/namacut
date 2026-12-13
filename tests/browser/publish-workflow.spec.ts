import { test, expect } from "@playwright/test";
import { importTestVideos, openTestEditor } from "./helpers/editor-fixtures";

test("social publish presets preview and apply frame, captions, and safe area", async ({ page }) => {
  await openTestEditor(page);
  await importTestVideos(page);

  await page.getByRole("button", { name: /Stories/ }).click();
  await expect(page.getByRole("img", { name: "Stories layout preview" })).toBeVisible();
  await expect(page.locator(".publish-export-spec")).toContainText("9:16");
  await page.getByRole("button", { name: "Apply and preview in the editor", exact: true }).click();

  await expect(page.getByRole("combobox", { name: "Output aspect ratio", exact: true })).toHaveValue("9:16");
  await expect(page.locator(".editor-safe-guide")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Subtitle safe area", exact: true })).toHaveValue("story");
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");

  await page.reload();
  await expect(page.getByRole("combobox", { name: "Output aspect ratio", exact: true })).toHaveValue("9:16");
  await expect(page.getByRole("combobox", { name: "Subtitle safe area", exact: true })).toHaveValue("story");
});
