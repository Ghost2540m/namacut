import test from "node:test";
import assert from "node:assert/strict";
import { createProject, isValidProject } from "../lib/editor/model.ts";
import { importTypeScript } from "./helpers/load-typescript.mjs";

const { createExportVariant, exportVariantFilename, MAX_EXPORT_JOBS } = await importTypeScript(new URL("../lib/editor/export-queue.ts", import.meta.url));
const { applyPublishPreset, getPublishExportVariant, getPublishPreset } = await importTypeScript(new URL("../lib/editor/publish-presets.ts", import.meta.url));
const options = { aspect: "9:16", fit: "cover", resolution: 720, format: "webm" };

function project() {
  const asset = { id: "original", name: "original.webm", blob: new Blob(["original source bytes"], { type: "video/webm" }), duration: 6, width: 1920, height: 1080, type: "video/webm" };
  return { ...createProject("نماکات"), assets: [asset], clips: [
    { id: "one", assetId: asset.id, name: "First", inPoint: 1, outPoint: 4, volume: .8, appearance: { title: "Captured title", brightness: .8 }, framing: { x: .2, y: .3, scale: 1.2 }, audio: { role: "voice", fadeIn: .2 }, transition: { type: "dissolve", duration: .3 } },
    { id: "two", assetId: asset.id, name: "Second", inPoint: 3, outPoint: 5, volume: .5, framing: { x: .8, scale: 1.5 } },
  ], overlays: [{ id: "layer", assetId: asset.id, name: "PIP", inPoint: 0, outPoint: 1, start: .5, volume: 0, x: .1, y: .1, width: .2 }], captions: [{ id: "caption", start: .1, end: .8, text: "Captured subtitle" }], subtitleStyle: { fontFamily: "Tahoma", color: "#ffffff" }, frame: { aspect: "16:9", fit: "contain" }, branding: { logoX: .1, logoWidth: .2 } };
}

test("export versions capture independent edits while preserving original source media", async () => {
  const current = project();
  const version = createExportVariant(current, options);
  assert(isValidProject(version));
  assert.notEqual(version, current);
  assert.notEqual(version.clips, current.clips);
  assert.notEqual(version.clips[0].appearance, current.clips[0].appearance);
  assert.notEqual(version.overlays, current.overlays);
  assert.deepEqual(version.frame, { aspect: "9:16", fit: "cover" });
  assert.equal(version.assets[0].width, 1920);
  assert.equal(version.assets[0].height, 1080);
  assert.equal(await version.assets[0].blob.text(), "original source bytes");
  current.name = "Changed afterwards";
  current.clips[0].appearance.title = "Changed title";
  current.clips[0].framing.x = .9;
  current.clips[0].transition.duration = .8;
  current.overlays[0].start = 2;
  current.captions[0].text = "Changed subtitle";
  current.subtitleStyle.color = "#000000";
  current.branding.logoWidth = .4;
  current.assets[0].blob = new Blob(["replacement"]);
  assert.equal(version.name, "نماکات");
  assert.equal(version.clips[0].appearance.title, "Captured title");
  assert.equal(version.clips[0].framing.x, .2);
  assert.equal(version.clips[0].transition.duration, .3);
  assert.equal(version.overlays[0].start, .5);
  assert.equal(version.captions[0].text, "Captured subtitle");
  assert.equal(version.subtitleStyle.color, "#ffffff");
  assert.equal(version.branding.logoWidth, .2);
  assert.equal(await version.assets[0].blob.text(), "original source bytes");
});

test("landscape, portrait and square versions have separate crops without changing the project", () => {
  const current = project();
  const left = { ...options, aspect: "16:9", framing: { x: 0, y: .25, scale: 2 } };
  const right = { ...options, aspect: "9:16", framing: { x: 1, y: .75, scale: 1.3 } };
  const landscape = createExportVariant(current, left);
  const portrait = createExportVariant(current, right);
  const square = createExportVariant(current, { ...options, aspect: "1:1", fit: "contain", resolution: 1080, format: "mp4" });
  for (const clip of landscape.clips) assert.deepEqual(clip.framing, left.framing);
  for (const clip of portrait.clips) assert.deepEqual(clip.framing, right.framing);
  left.framing.x = .5;
  landscape.clips[0].framing.x = .1;
  assert.equal(landscape.clips[1].framing.x, 0);
  assert.equal(portrait.clips[0].framing.x, 1);
  assert.deepEqual(square.clips.map((clip) => clip.framing), current.clips.map((clip) => clip.framing));
  assert.deepEqual(current.frame, { aspect: "16:9", fit: "contain" });
  assert.equal(current.clips[0].framing.x, .2);
  assert.deepEqual(landscape.overlays, current.overlays);
});

test("export variants reject empty projects and malformed output settings", () => {
  assert.equal(MAX_EXPORT_JOBS, 6);
  assert.throws(() => createExportVariant(createProject(), options), /invalid-export-variant/);
  for (const invalid of [
    null, {}, { ...options, aspect: undefined }, { ...options, fit: undefined },
    { ...options, aspect: "4:3" }, { ...options, fit: "stretch" },
    { ...options, resolution: 2160 }, { ...options, format: "avi" },
    { ...options, framing: { x: -.1 } }, { ...options, framing: { y: Infinity } },
    { ...options, framing: { scale: 4 } },
  ]) assert.throws(() => createExportVariant(project(), invalid), /invalid-export-variant/);
});

test("social publish variants snapshot destination-specific frame and Persian caption safe-area settings", () => {
  const current = project();
  for (const destination of ["reels", "stories", "youtube", "podcast"]) {
    const preset = getPublishPreset(destination);
    const snapshot = createExportVariant(applyPublishPreset(current, preset), getPublishExportVariant(preset));
    assert(isValidProject(snapshot));
    assert.deepEqual(snapshot.frame, { aspect: preset.aspect, fit: preset.fit });
    assert.equal(snapshot.subtitleStyle.fontFamily, "Vazirmatn");
    assert.equal(snapshot.subtitleStyle.safeArea, preset.subtitleStyle.safeArea);
    assert.equal(snapshot.subtitleStyle.position, preset.subtitleStyle.position);
    assert.equal(snapshot.subtitleStyle.fontSize, preset.subtitleStyle.fontSize);
    assert.equal(snapshot.captions[0].text, "Captured subtitle");
    assert.equal(snapshot.captions[0].start, .1);
  }
  const reel = getPublishPreset("reels");
  const snapshot = createExportVariant(applyPublishPreset(current, reel), getPublishExportVariant(reel));
  snapshot.subtitleStyle.color = "#000000";
  assert.equal(current.subtitleStyle.color, "#ffffff");
  assert.deepEqual(current.frame, { aspect: "16:9", fit: "contain" });
});

test("output names retain readable Unicode and have distinct safe variant suffixes", () => {
  assert.equal(exportVariantFilename("../سلام: Product?/", options, 2), "سلام Product-9x16-720p-2.webm");
  assert.equal(exportVariantFilename("...", { ...options, aspect: "1:1", resolution: 1080, format: "mp4" }, 3), "namacut-1x1-1080p-3.mp4");
  assert.notEqual(exportVariantFilename("Project", options, 1), exportVariantFilename("Project", options, 2));
  assert.equal(exportVariantFilename("A".repeat(100), options, 1).split("-")[0].length, 80);
});
