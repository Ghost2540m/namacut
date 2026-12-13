import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../lib/editor/publish-presets.ts", import.meta.url), "utf8");
const javascript = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { applyPublishPreset, getPublishExportVariant, getPublishPreset, PUBLISH_PRESETS } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);

function project() {
  return {
    version: 1, id: "project-one", name: "Episode", updatedAt: 1,
    assets: [{ id: "asset", blob: new Blob(["source"]) }],
    clips: [{ id: "clip", assetId: "asset", name: "Camera", inPoint: 1, outPoint: 8, volume: 0.7, framing: { x: 0.2, y: 0.8, scale: 1.5 } }],
    captions: [{ id: "cue", start: 2, end: 3, text: "سلام" }],
    subtitleStyle: { fontFamily: "Arial", fontSize: 0.03, color: "#ffff00", position: "top" },
    branding: { logoDataUrl: "data:image/png;base64,YQ==", logoX: 0.2, logoWidth: 0.12 },
  };
}

test("publish destinations provide platform frame and export defaults", () => {
  assert.equal(PUBLISH_PRESETS.length, 4);
  assert.deepEqual(getPublishExportVariant(getPublishPreset("reels")), { aspect: "9:16", fit: "cover", resolution: 1080, format: "mp4" });
  assert.equal(getPublishPreset("podcast").fit, "contain");
  assert.equal(getPublishPreset("stories").subtitleStyle.position, "center");
  assert.throws(() => getPublishPreset("other"), { message: "unknown-publish-destination" });
});

test("applying a publish preset changes presentation defaults while preserving edits and media", () => {
  const original = project();
  const result = applyPublishPreset(original, getPublishPreset("reels"));
  assert.deepEqual(result.frame, { aspect: "9:16", fit: "cover" });
  assert.equal(result.subtitleStyle.fontFamily, "Vazirmatn");
  assert.equal(result.captions, original.captions);
  assert.equal(result.assets, original.assets);
  assert.equal(result.clips, original.clips);
  assert.deepEqual(result.branding, { ...original.branding, logoY: 0.08 });
  assert.equal(original.frame, undefined);
  assert.equal(original.subtitleStyle.fontFamily, "Arial");
});

test("a missing logo stays optional and safe defaults remain available for podcast framing", () => {
  const original = project(); original.branding = undefined;
  const result = applyPublishPreset(original, getPublishPreset("podcast"));
  assert.equal(result.branding, undefined);
  assert.deepEqual(result.frame, { aspect: "16:9", fit: "contain" });
  assert.equal(result.subtitleStyle.fontSize, 0.05);
});
