import test from "node:test";
import assert from "node:assert/strict";
import { importTypeScript } from "./helpers/load-typescript.mjs";
const { createProject, isValidProject } = await importTypeScript(new URL("../lib/editor/model.ts", import.meta.url));
const { frameDimensions, pictureRect } = await importTypeScript(new URL("../lib/editor/framing.ts", import.meta.url));
const { removeUnusedMedia, unusedMedia } = await importTypeScript(new URL("../lib/editor/project-media.ts", import.meta.url));
const { createProjectArchive, restoreProjectArchive } = await importTypeScript(new URL("../lib/editor/archive.ts", import.meta.url));

function studioProject() {
  const asset = { id: "v", name: "source.webm", blob: new Blob(["video"], { type: "video/webm" }), duration: 5, width: 320, height: 180, type: "video/webm" };
  return { ...createProject("Studio"), assets: [asset], clips: [{ id: "c", assetId: "v", name: "Clip", inPoint: 0, outPoint: 5, volume: 1, audio: { fadeIn: .5, role: "voice" }, framing: { x: .2, y: .5, scale: 1.5 } }], captions: [{ id: "s", start: .5, end: 2, text: "سلام\nنماکات" }], subtitleStyle: { fontSize: .05, fontFamily: "Tahoma", color: "#ffffff", background: true }, frame: { aspect: "9:16", fit: "cover" }, templateAppearance: { title: "Intro", titleFont: "Georgia" }, branding: { logoDataUrl: "data:image/png;base64,aGVsbG8=", logoX: .04, logoWidth: .15 } };
}

test("new studio settings remain optional and survive portable backups", async () => {
  assert.equal(isValidProject(createProject()), true);
  const project = studioProject(); assert.equal(isValidProject(project), true);
  const restored = await restoreProjectArchive(await createProjectArchive(project));
  for (const key of ["captions", "subtitleStyle", "frame", "templateAppearance", "branding", "clips"]) assert.deepEqual(restored[key], project[key]);
  assert.notEqual(restored.id, project.id);
});

test("saved studio settings reject unsafe fonts, transforms, audio and captions", () => {
  const valid = studioProject();
  for (const patch of [
    { frame: { aspect: "bogus" } }, { branding: { logoDataUrl: "data:image/svg+xml;base64,abc" } },
    { branding: { logoWidth: 2 } }, { subtitleStyle: { color: "url(x)", fontSize: .05 } },
    { subtitleStyle: { fontSize: Infinity } }, { captions: [{ id: "s", start: 2, end: 1, text: "x" }] },
    { captions: [{ id: "s", start: 0, end: 1, text: "x".repeat(1001) }] },
    { clips: [{ ...valid.clips[0], framing: { scale: 4 } }] },
    { clips: [{ ...valid.clips[0], audio: { fadeIn: NaN } }] },
    { templateAppearance: { titleFont: "bad;font" } },
  ]) assert.equal(isValidProject({ ...valid, ...patch }), false, JSON.stringify(patch));
});

test("output dimensions honor aspect ratios and stay in supported encoder bounds", () => {
  const source = { width: 320, height: 180 };
  assert.deepEqual(frameDimensions({ aspect: "9:16" }, source, 1080), { width: 1080, height: 1920 });
  assert.deepEqual(frameDimensions({ aspect: "1:1" }, source, 720), { width: 720, height: 720 });
  assert.deepEqual(frameDimensions({ aspect: "16:9" }, source, 1080), { width: 1920, height: 1080 });
  assert.deepEqual(frameDimensions(undefined, { width: 600, height: 400 }), { width: 1080, height: 720 });
  const tall = frameDimensions(undefined, { width: 100, height: 10000 }, 1080);
  assert(tall.height <= 2160 && tall.width >= 2 && tall.width % 2 === 0 && tall.height % 2 === 0);
});

test("framing letterboxes by default and pans crop in either direction", () => {
  assert.deepEqual(pictureRect(320, 180, 720, 720), { x: 0, y: 157.5, width: 720, height: 405 });
  const left = pictureRect(320, 180, 720, 1280, { fit: "cover" }, { x: 0 });
  const right = pictureRect(320, 180, 720, 1280, { fit: "cover" }, { x: 1 });
  assert(Math.abs(left.x) < 1e-9); assert(right.x < -1000); assert.equal(right.width + right.x, 720);
});

test("cleanup retains sources used by any video or audio layer and is undoable", () => {
  const original = studioProject();
  original.assets.push({ ...original.assets[0], id: "layer" }, { ...original.assets[0], id: "unused" });
  original.overlays = [{ ...original.clips[0], id: "overlay", assetId: "layer", start: 0 }];
  assert.deepEqual(unusedMedia(original).map((asset) => asset.id), ["unused"]);
  const cleaned = removeUnusedMedia(original);
  assert.deepEqual(cleaned.assets.map((asset) => asset.id), ["v", "layer"]);
  assert.equal(original.assets.length, 3); assert.equal(cleaned.captions, original.captions);
  assert.equal(removeUnusedMedia(cleaned), cleaned);
});
