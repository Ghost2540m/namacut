import test from "node:test";
import assert from "node:assert/strict";
import { importTypeScript } from "./helpers/load-typescript.mjs";

const motion = await importTypeScript(new URL("../lib/editor/motion.ts", import.meta.url));
const tracker = await importTypeScript(new URL("../lib/editor/tracking.ts", import.meta.url));
const { drawStyledFrame, drawClipOverlay } = await importTypeScript(new URL("../lib/editor/appearance.ts", import.meta.url));
const { drawBranding, pictureRect } = await importTypeScript(new URL("../lib/editor/framing.ts", import.meta.url));
const model = await importTypeScript(new URL("../lib/editor/model.ts", import.meta.url));
const close = (actual, expected, tolerance = 1e-8) => assert(Math.abs(actual - expected) < tolerance, `${actual} vs ${expected}`);

test("sparse motion properties interpolate independently and endpoint/default values hold", () => {
  const keys = [{ time: 0, x: 0, opacity: .2 }, { time: 1, y: .8 }, { time: 2, x: 1, opacity: 1 }];
  const defaults = { x: .5, y: .5, scale: 1.5, opacity: 1 };
  assert.deepEqual(motion.resolveMotionKeyframes(keys, .5, defaults), { x: .25, y: .8, scale: 1.5, opacity: .4 });
  assert.deepEqual(motion.resolveMotionKeyframes(keys, -1, defaults), { x: 0, y: .8, scale: 1.5, opacity: .2 });
  assert.deepEqual(motion.resolveMotionKeyframes(keys, 10, defaults), { x: 1, y: .8, scale: 1.5, opacity: 1 });
  assert.deepEqual(motion.resolveMotionKeyframes(undefined, 1, defaults), defaults);
  assert.deepEqual(motion.resolveMotionKeyframes(keys, NaN, defaults), defaults);
  assert.equal(keys[0].x, 0);
});

test("easing applies smoothstep to each segment and motion output stays in supported bounds", () => {
  const keys = [{ time: 0, x: 0, easing: "ease-in-out" }, { time: 2, x: 1 }];
  close(motion.resolveMotionKeyframes(keys, .5).x, .15625);
  close(motion.resolveMotionKeyframes(keys, 1).x, .5);
  const transient = motion.resolveMotionKeyframes([{ time: 0, x: -1, y: 4, scale: 9, opacity: -2 }], 0);
  assert.deepEqual(transient, { x: 0, y: 1, scale: 3, opacity: 0 });
});

test("motion slices preserve sparse boundary values and remap output-relative times", () => {
  const keys = [{ time: 0, x: 0 }, { time: 1, y: .75 }, { time: 2, x: 1 }];
  const sliced = motion.sliceMotionKeyframes(keys, .5, 1.5);
  assert.equal(sliced[0].time, 0); assert.equal(sliced.at(-1).time, 1);
  close(sliced[0].x, .25); close(sliced.at(-1).x, .75); close(sliced[0].y, .75);
  assert.deepEqual(motion.retimeMotionKeyframes(keys, .5).map((key) => key.time), [0, .5, 1]);
  assert.deepEqual(keys.map((key) => key.time), [0, 1, 2]);
  const clip = { id: "c", assetId: "a", name: "Clip", inPoint: 0, outPoint: 2, volume: 1, motion: { picture: keys } };
  const retained = model.sliceClipRange(clip, .5, 1.5);
  close(motion.resolveMotionKeyframes(retained.motion.picture, 0).x, .25);
});

test("tracked positions replace position tracks while preserving existing scale and opacity", () => {
  const existing = [{ time: 0, x: 0, scale: 1, opacity: .4 }, { time: 2, x: 1, scale: 2, opacity: 1 }];
  const tracked = [{ time: 0, x: .2, y: .3 }, { time: 1, x: .6, y: .4 }, { time: 2, x: .8, y: .5 }];
  const merged = motion.mergeTrackedMotion(existing, tracked, motion.DEFAULT_MOTION);
  assert.deepEqual(merged.map((key) => [key.time, key.x, key.y]), [[0, .2, .3], [1, .6, .4], [2, .8, .5]]);
  close(merged[1].scale, 1.5); close(merged[1].opacity, .7);
  assert.equal(existing[0].x, 0);
  const bounded = motion.mergeTrackedMotion(existing, Array.from({ length: 250 }, (_, index) => ({ time: index / 100, x: .5, y: .5 })), motion.DEFAULT_MOTION);
  assert(bounded.length <= motion.MAX_MOTION_KEYS); assert(bounded.some((key) => key.time === 0)); assert(bounded.some((key) => key.time === 2));
});

function canvasSpy() {
  return {
    calls: [], stack: [], filter: "none", globalAlpha: 1, fillStyle: "black", direction: "ltr",
    save() { this.stack.push({ filter: this.filter, globalAlpha: this.globalAlpha, fillStyle: this.fillStyle, direction: this.direction }); },
    restore() { Object.assign(this, this.stack.pop()); },
    fillRect(...rect) { this.calls.push({ action: "background", rect, alpha: this.globalAlpha }); },
    drawImage(...args) { this.calls.push({ action: "image", rect: args.slice(1), alpha: this.globalAlpha }); },
    measureText(text) { return { width: text.length * 8 }; },
    strokeText() {},
    fillText(text, x, y) { this.calls.push({ action: "text", text, x, y, alpha: this.globalAlpha }); },
  };
}

test("shared compositor uses output-time picture/title motion even when the source frame is frozen", () => {
  const context = canvasSpy(), clip = { id: "c", assetId: "a", name: "Clip", inPoint: 0, outPoint: 4, volume: 1, playback: { freeze: { at: .5, duration: 2 } }, appearance: { title: "MOVE", fadeIn: 1 }, motion: {
    picture: [{ time: 0, x: 0, scale: 2, opacity: 0 }, { time: 2, x: 1, scale: 2, opacity: 1 }],
    title: [{ time: 0, x: .2, y: .2, opacity: .4 }, { time: 2, x: .8, y: .8, opacity: 1 }],
  } };
  drawStyledFrame(context, { videoWidth: 320, videoHeight: 180 }, clip, 320, 180, .5, undefined, 1);
  const image = context.calls.find((call) => call.action === "image"), text = context.calls.find((call) => call.action === "text");
  assert.deepEqual(image.rect, [-160, -90, 640, 360]); close(image.alpha, .5);
  close(text.x, 160); close(text.y, 90); close(text.alpha, .7); assert.equal(context.globalAlpha, 1);
  const early = canvasSpy(); drawClipOverlay(early, clip, 320, 180, .5, 0);
  assert.equal(early.calls.length, 0);
});

test("logo keyframes use the project clock with scale, position and opacity", () => {
  const context = canvasSpy(), branding = { logoWidth: .1, keyframes: [{ time: 0, x: 0, y: 0, scale: 1, opacity: 0 }, { time: 4, x: .5, y: .5, scale: 2, opacity: 1 }] };
  drawBranding(context, { naturalWidth: 40, naturalHeight: 20 }, branding, 320, 180, 2);
  const call = context.calls[0];
  assert.deepEqual(call.rect, [80, 45, 48, 24]); close(call.alpha, .5); assert.equal(context.globalAlpha, 1);
});

function texturedFrame(offsetX = 0, offsetY = 0) {
  const width = 96, height = 64, data = new Uint8Array(width * height).fill(11);
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) data[(20 + offsetY + y) * width + 17 + offsetX + x] = 60 + (x * 37 + y * 61 + x * y * 3) % 180;
  return { width, height, data };
}

test("actual textured image patches track a moving subject across sampled frames", () => {
  const first = texturedFrame(), point = { x: .3, y: .5 }, template = tracker.createTrackingTemplate(first, point, .3);
  let previous = point;
  for (const [dx, dy] of [[6, 2], [12, 4], [18, 6]]) {
    const found = tracker.matchTrackingTemplate(texturedFrame(dx, dy), template, previous);
    close(found.x, point.x + dx / 95); close(found.y, point.y + dy / 63); assert(found.confidence > .98);
    previous = found;
  }
  assert.equal(template.data.length, template.width * template.height);
});

test("textureless selections, invalid points and a lost subject fail without invented motion", () => {
  const blank = { width: 96, height: 64, data: new Uint8Array(96 * 64) };
  assert.throws(() => tracker.createTrackingTemplate(blank, { x: .5, y: .5 }), (error) => error.code === "low-texture");
  assert.throws(() => tracker.createTrackingTemplate(texturedFrame(), { x: NaN, y: .5 }), (error) => error.code === "invalid-selection");
  const template = tracker.createTrackingTemplate(texturedFrame(), { x: .3, y: .5 }, .3);
  assert.throws(() => tracker.matchTrackingTemplate(blank, template, { x: .3, y: .5 }), (error) => error.code === "subject-lost");
});

test("grayscale and tracked crop positions come from pixel luminance and real cover geometry", () => {
  const frame = tracker.toGrayFrame({ width: 3, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]) });
  assert.deepEqual([...frame.data], [76, 150, 29]);
  for (const subjectX of [.25, .5, .75]) {
    const point = tracker.trackedCrop({ x: subjectX, y: .5 }, 1920, 1080, 720, 1280);
    const rect = pictureRect(1920, 1080, 720, 1280, { fit: "cover" }, point);
    close(rect.x + rect.width * subjectX, 360); close(point.y, .5);
  }
  assert.equal(tracker.trackedCrop({ x: 0, y: .5 }, 1920, 1080, 720, 1280).x, 0);
  assert.equal(tracker.trackedCrop({ x: 1, y: .5 }, 1920, 1080, 720, 1280).x, 1);
});
