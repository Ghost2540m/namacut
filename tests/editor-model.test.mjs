import test from "node:test";
import assert from "node:assert/strict";
import { createProject, clipAtTime, splitClip, moveClip, timelineDuration, isValidProject, isValidClipAppearance, formatTime } from "../lib/editor/model.ts";
import { importTypeScript } from "./helpers/load-typescript.mjs";
const { DEFAULT_CLIP_APPEARANCE, resolveClipAppearance, getClipFilter, getClipOpacity, drawStyledFrame, drawClipOverlay } = await importTypeScript(new URL("../lib/editor/appearance.ts", import.meta.url));

const clip = { id: "a", assetId: "source", name: "Sample", inPoint: 2, outPoint: 12, volume: 1 };

test("split preserves source bounds, volume and total duration", () => {
  const result = splitClip([clip], "a", 7, "b");
  assert.equal(result.length, 2);
  assert.deepEqual(result.map(c => [c.inPoint, c.outPoint]), [[2, 7], [7, 12]]);
  assert.equal(timelineDuration(result), 10);
  assert.equal(result[1].volume, 1);
});
test("rejects splits at edges or with invalid positions", () => {
  const original = [clip];
  for (const at of [2, 2.01, 11.99, 12, NaN]) assert.equal(splitClip(original, "a", at, "b"), original);
});
test("allows exact minimum cuts despite floating point rounding", () => {
  const result = splitClip([{ ...clip, inPoint: 0.2, outPoint: 0.5 }], "a", 0.3, "b");
  assert.equal(result.length, 2);
  assert(Math.abs(timelineDuration(result) - 0.3) < 1e-9);
});
test("timeline maps global time across source in-points and exact boundaries", () => {
  const clips = [clip, { ...clip, id: "b", inPoint: 20, outPoint: 24 }];
  assert.equal(clipAtTime(clips, 0).sourceTime, 2);
  assert.equal(clipAtTime(clips, 10).clip.id, "b");
  assert.equal(clipAtTime(clips, 12).sourceTime, 22);
  assert.equal(clipAtTime(clips, 100).sourceTime, 24);
  assert.equal(clipAtTime([], 0), null);
});
test("reordering does not mutate or lose clips", () => {
  const original = [clip, { ...clip, id: "b" }];
  assert.deepEqual(moveClip(original, "b", -1).map(c => c.id), ["b", "a"]);
  assert.equal(original[0].id, "a");
  assert.equal(moveClip(original, "a", -1), original);
  assert.equal(moveClip(original, "missing", 1), original);
});
test("saved projects validate media, clip references and bounds", () => {
  const project = createProject();
  assert.equal(isValidProject(project), true);
  project.assets = [{ id: "source", name: "sample.webm", blob: new Blob(["video"]), duration: 20, width: 1280, height: 720, type: "video/webm" }];
  project.clips = [clip];
  assert.equal(isValidProject(project), true);
  assert.equal(isValidProject({ ...project, clips: [{ ...clip, outPoint: 30 }] }), false);
  assert.equal(isValidProject({ ...project, clips: [{ ...clip, assetId: "unknown" }] }), false);
  assert.equal(isValidProject({ ...project, clips: [{ ...clip, volume: NaN }] }), false);
});
test("time formatting handles minute boundaries and invalid input", () => {
  assert.equal(formatTime(61.25), "01:01.2");
  assert.equal(formatTime(59.99), "00:59.9");
  assert.equal(formatTime(Infinity), "00:00.0");
});

function sampleProject() {
  return {
    ...createProject("Sample project"),
    assets: [{ id: "source", name: "sample.webm", blob: new Blob(["video"]), duration: 20, width: 1280, height: 720, type: "video/webm" }],
    clips: [{ ...clip }],
  };
}

test("new projects have distinct IDs while legacy current projects stay valid", () => {
  const first = createProject();
  const second = createProject();
  assert.notEqual(first.id, second.id);
  assert.match(first.id, /^[0-9a-f-]{36}$/);
  assert.equal(isValidProject(first), true);
  assert.equal(isValidProject({ ...first, id: "current" }), true);
  for (const id of ["", "../current", "contains space", "a".repeat(129)]) assert.equal(isValidProject({ ...first, id }), false);
});

test("project metadata rejects malformed timestamps and overlong names", () => {
  const project = sampleProject();
  for (const updatedAt of [NaN, Infinity, -1, "today", undefined]) assert.equal(isValidProject({ ...project, updatedAt }), false);
  assert.equal(isValidProject({ ...project, name: "a".repeat(81) }), false);
  assert.equal(isValidProject({ ...project, clips: [{ ...clip, name: undefined }] }), false);
  assert.equal(isValidProject({ ...project, assets: [{ ...project.assets[0], blob: new Blob() }] }), false);
  assert.equal(isValidProject({ ...project, assets: [{ ...project.assets[0], thumbnail: "https://outside.example/tracking.jpg" }] }), false);
});

test("appearance validation accepts defaults and bounded controls", () => {
  assert.equal(isValidClipAppearance({}), true);
  assert.equal(isValidClipAppearance(DEFAULT_CLIP_APPEARANCE), true);
  assert.equal(isValidClipAppearance({ brightness: 0, contrast: 2, saturation: 0.5, fadeIn: 10, fadeOut: 0, title: "عنوان فارسی", titlePosition: "top", textColor: "#Af0" }), true);
  const project = sampleProject();
  assert.equal(isValidProject({ ...project, clips: [{ ...clip, appearance: { title: "a".repeat(120), textColor: "#ffffff" } }] }), true);
  assert.equal(isValidProject({ ...project, clips: [{ ...clip, appearance: { title: "a".repeat(121) } }] }), false);
});

test("appearance validation rejects nonfinite values and unsafe colors", () => {
  for (const field of ["brightness", "contrast", "saturation"]) {
    for (const value of [-0.01, 2.01, NaN, Infinity, "1"]) assert.equal(isValidClipAppearance({ [field]: value }), false, `${field}: ${value}`);
  }
  for (const value of [-0.1, 10.1, NaN, "1"]) assert.equal(isValidClipAppearance({ fadeIn: value }), false);
  for (const value of [null, [], "color", { title: 3 }, { titlePosition: "left" }, { textColor: "red" }, { textColor: "#12345" }, { textColor: "url(https://outside.example)" }]) assert.equal(isValidClipAppearance(value), false);
});

test("split preserves appearance without mutating the original clip", () => {
  const original = { ...clip, appearance: { brightness: 1.2, title: "A title" } };
  const result = splitClip([original], "a", 7, "b");
  assert.deepEqual(result[0].appearance, original.appearance);
  assert.deepEqual(result[1].appearance, original.appearance);
  assert.equal(original.outPoint, 12);
});

test("audio assets are valid on secondary tracks and never on the base video track", () => {
  const project = sampleProject();
  const audio = { id: "audio", name: "music.wav", blob: new Blob(["audio"]), duration: 15, width: 0, height: 0, type: "audio/wav", kind: "audio" };
  const overlay = { ...clip, id: "music", assetId: "audio", start: 1 };
  const mixed = { ...project, assets: [...project.assets, audio], overlays: [overlay] };
  assert.equal(isValidProject(mixed), true);
  assert.equal(isValidProject({ ...mixed, clips: [{ ...clip, assetId: "audio" }], overlays: [] }), false);
  assert.equal(isValidProject({ ...project, assets: [{ ...project.assets[0], width: 0, height: 0 }] }), false);
  assert.equal(isValidProject({ ...project, assets: [{ ...project.assets[0], kind: "unknown" }] }), false);
});

test("secondary video geometry, time and IDs are bounded", () => {
  const project = sampleProject();
  const overlay = { ...clip, id: "pip", start: 100, x: 0.64, y: 0.04, width: 0.32, appearance: { title: "Picture in picture" } };
  assert.equal(isValidProject({ ...project, overlays: [overlay] }), true, "overlays may extend beyond a shortened base timeline");
  for (const patch of [{ start: -1 }, { start: 86401 }, { start: NaN }, { x: -0.1 }, { y: 1.1 }, { width: 0.04 }, { width: 1.01 }, { volume: Infinity }, { outPoint: 100 }, { assetId: "unknown" }, { id: "a" }, { appearance: { saturation: 3 } }]) {
    assert.equal(isValidProject({ ...project, overlays: [{ ...overlay, ...patch }] }), false, JSON.stringify(patch));
  }
  assert.equal(isValidProject({ ...project, overlays: {} }), false);
});

test("render defaults keep legacy videos unchanged and normalize transient invalid controls", () => {
  assert.deepEqual(resolveClipAppearance(clip), DEFAULT_CLIP_APPEARANCE);
  assert.equal(getClipFilter(clip), "none");
  assert.equal(getClipFilter({ appearance: { brightness: 1.25, contrast: 0.75, saturation: 0 } }), "brightness(1.25) contrast(0.75) saturate(0)");
  const resolved = resolveClipAppearance({ appearance: { brightness: Infinity, contrast: -1, saturation: 8, fadeIn: -1, fadeOut: NaN, titlePosition: "outside", textColor: "invalid" } });
  assert.equal(resolved.brightness, 1);
  assert.equal(resolved.contrast, 0);
  assert.equal(resolved.saturation, 2);
  assert.equal(resolved.fadeIn, 0);
  assert.equal(resolved.fadeOut, 0);
  assert.equal(resolved.titlePosition, "bottom");
  assert.equal(resolved.textColor, "#ffffff");
});

test("fades use source in-point and clamp to trimmed clip duration", () => {
  const faded = { ...clip, appearance: { fadeIn: 2, fadeOut: 2 } };
  for (const [time, alpha] of [[2, 0], [3, 0.5], [4, 1], [10, 1], [11, 0.5], [12, 0]]) assert.equal(getClipOpacity(faded, time), alpha);
  assert.equal(getClipOpacity(clip, 4), 1);
  assert.equal(getClipOpacity(faded, NaN), 0);
  assert.equal(getClipOpacity({ ...faded, inPoint: 2, outPoint: 3, appearance: { fadeIn: 10, fadeOut: 10 } }, 2.5), 0.5);
});

function canvasSpy() {
  return {
    calls: [], stack: [], filter: "none", globalAlpha: 1, fillStyle: "black", direction: "ltr",
    save() { this.stack.push({ filter: this.filter, globalAlpha: this.globalAlpha, fillStyle: this.fillStyle, direction: this.direction }); },
    restore() { Object.assign(this, this.stack.pop()); },
    fillRect(...rect) { this.calls.push({ action: "background", rect, color: this.fillStyle, filter: this.filter, alpha: this.globalAlpha }); },
    drawImage(...args) { this.calls.push({ action: "video", rect: args.slice(1), filter: this.filter, alpha: this.globalAlpha }); },
    measureText(text) { return { width: Array.from(text).length * 8 }; },
    strokeText(text) { this.calls.push({ action: "outline", text }); },
    fillText(text, x, y, maxWidth) { this.calls.push({ action: "title", text, x, y, maxWidth, direction: this.direction, filter: this.filter, alpha: this.globalAlpha, color: this.fillStyle }); },
  };
}

test("shared compositor letterboxes video and applies color/fade to picture and title", () => {
  const context = canvasSpy();
  const styled = { ...clip, appearance: { brightness: 0.5, fadeIn: 2, title: "Title", titlePosition: "center", textColor: "#f00" } };
  drawStyledFrame(context, { videoWidth: 640, videoHeight: 360 }, styled, 320, 320, 3);
  assert.deepEqual(context.calls[0], { action: "background", rect: [0, 0, 320, 320], color: "#000000", filter: "none", alpha: 1 });
  assert.deepEqual(context.calls.find(call => call.action === "video"), { action: "video", rect: [0, 70, 320, 180], filter: "brightness(0.5) contrast(1) saturate(1)", alpha: 0.5 });
  const title = context.calls.find(call => call.action === "title");
  assert.equal(title.text, "Title");
  assert.equal(title.filter, "none");
  assert.equal(title.alpha, 0.5);
  assert.equal(title.color, "#f00");
  assert.equal(context.globalAlpha, 1, "canvas state restored for callers");
});

test("title rendering supports RTL and caps long wrapped text to four lines", () => {
  const context = canvasSpy();
  drawClipOverlay(context, { ...clip, appearance: { title: "عنوان فارسی", titlePosition: "top" } }, 320, 180, 4);
  assert.equal(context.calls.find(call => call.action === "title").direction, "rtl");
  assert(context.calls.find(call => call.action === "title").y < 90);
  const wrapped = canvasSpy();
  drawClipOverlay(wrapped, { ...clip, appearance: { title: "a".repeat(120) } }, 100, 720, 4);
  const lines = wrapped.calls.filter(call => call.action === "title");
  assert.equal(lines.length, 4);
  assert(lines[3].text.endsWith("…"));
  assert(lines.every(line => wrapped.measureText(line.text).width <= line.maxWidth));
});
