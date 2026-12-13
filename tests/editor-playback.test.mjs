import test from "node:test";
import assert from "node:assert/strict";
import { createProject, clipDuration, clipAtTime, sourceAtClipTime, clipTimeAtSource, playbackRateAtClipTime, sliceClipRange, splitClip, timelineDuration, isValidProject } from "../lib/editor/model.ts";
import { importTypeScript } from "./helpers/load-typescript.mjs";
const { changeClipPlayback, insertFreezeFrame } = await importTypeScript(new URL("../lib/editor/playback.ts", import.meta.url));
const { createExportVariant } = await importTypeScript(new URL("../lib/editor/export-queue.ts", import.meta.url));
const { createProjectArchive, restoreProjectArchive } = await importTypeScript(new URL("../lib/editor/archive.ts", import.meta.url));

const base = { id: "clip", assetId: "source", name: "Source", inPoint: 2, outPoint: 10, volume: .8 };
function project() {
  return { ...createProject("Playback"), assets: [{ id: "source", name: "Source", blob: new Blob(["source-media"]), type: "video/webm", duration: 12, width: 320, height: 180 }], clips: [{ ...base }], captions: [{ id: "cue", start: 2, end: 4, text: "hello world", words: [{ text: "hello", start: 2, end: 3 }, { text: "world", start: 3, end: 4, color: "#ffff00" }] }], overlays: [{ ...base, id: "layer", start: 4 }], beatMarkers: [1, 2, 4, 7], branding: { keyframes: [{ time: 0, x: 0 }, { time: 8, x: 1 }] } };
}
const close = (a, b, tolerance = 1e-8) => assert(Math.abs(a - b) < tolerance, `${a} vs ${b}`);

test("constant speed and continuous ramps map output/source clocks reversibly", () => {
  for (const playback of [undefined, { rate: .25 }, { rate: 4 }, { ramp: { from: .25, to: 4 } }, { ramp: { from: 4, to: .25 } }, { ramp: { from: 2, to: 2 } }]) {
    const clip = { ...base, playback }, duration = clipDuration(clip);
    close(sourceAtClipTime(clip, 0), 2); close(sourceAtClipTime(clip, duration), 10);
    let previous = -1;
    for (let step = 0; step <= 100; step++) {
      const elapsed = duration * step / 100, source = sourceAtClipTime(clip, elapsed);
      assert(source > previous); previous = source;
      close(clipTimeAtSource(clip, source), elapsed);
      assert(playbackRateAtClipTime(clip, elapsed) >= .25 && playbackRateAtClipTime(clip, elapsed) <= 4);
    }
  }
  close(clipDuration({ ...base, playback: { rate: 2 } }), 4);
  close(clipDuration({ ...base, playback: { ramp: { from: 1, to: 2 } } }), 8 * Math.log(2));
});

test("splitting a ramp retains its source path, duration and bounded motion slices", () => {
  const clip = { ...base, playback: { ramp: { from: .5, to: 3 } }, motion: { picture: [{ time: 0, x: 0 }, { time: 3, x: .4 }, { time: 6, x: 1 }] } };
  const duration = clipDuration(clip), cut = duration * .4;
  const pieces = splitClip([clip], clip.id, sourceAtClipTime(clip, cut), "second");
  assert.equal(pieces.length, 2); close(timelineDuration(pieces), duration);
  for (let index = 0; index <= 50; index++) {
    const time = duration * index / 50;
    close(clipAtTime(pieces, time).sourceTime, sourceAtClipTime(clip, time));
  }
  assert.equal(pieces[1].motion.picture[0].time, 0);
  assert(pieces[1].motion.picture.every((key) => key.time >= 0 && key.time <= clipDuration(pieces[1]) + 1e-7));
  assert.throws(() => sliceClipRange(clip, 0, .01));
});

test("freeze sections hold a silent source frame and trim in output seconds", () => {
  const clip = { ...base, playback: { freeze: { at: 5, duration: 3 } } };
  assert.equal(clipDuration(clip), 3);
  for (const time of [0, 1, 3]) assert.equal(sourceAtClipTime(clip, time), 5);
  const sliced = sliceClipRange(clip, .5, 2, "slice");
  assert.equal(clipDuration(sliced), 1.5); assert.equal(sliced.playback.freeze.at, 5);
  const clips = [clip]; assert.equal(splitClip(clips, clip.id, 5, "bad"), clips);
});

test("rate edits retime words, beats, logo keys and layer starts without replacing sources", () => {
  const original = project(), next = changeClipPlayback(original, "clip", { rate: 2 });
  assert.equal(isValidProject(next), true);
  assert.equal(next.assets, original.assets); assert.equal(original.clips[0].playback, undefined);
  assert.deepEqual(next.captions[0].words.map((word) => [word.start, word.end]), [[1, 1.5], [1.5, 2]]);
  assert.equal(next.captions[0].words[1].color, "#ffff00");
  assert.deepEqual(next.beatMarkers, [.5, 1, 2, 3.5]);
  assert.equal(next.overlays[0].start, 2); assert.equal(next.overlays[0].playback, undefined);
  assert.equal(next.branding.keyframes[1].time, 4);
});

test("rate changes around clamped transitions retain monotonic annotation order", () => {
  const original = project(); original.clips = [{ ...base, transition: { type: "dissolve", duration: 2 } }, { ...base, id: "second" }];
  original.beatMarkers = Array.from({ length: 141 }, (_, index) => index / 10);
  for (const id of ["clip", "second"]) {
    const next = changeClipPlayback(original, id, { ramp: { from: 4, to: .5 } });
    assert.equal(isValidProject(next), true);
    assert(next.beatMarkers.every((time, index) => index === 0 || time > next.beatMarkers[index - 1]));
  }
});

test("inserting a freeze splits the source and ripples annotations while preserving the original", () => {
  const original = project(); let id = 0;
  const result = insertFreezeFrame(original, "clip", 3, 2, () => `new-${++id}`), next = result.project;
  assert.equal(next.clips.length, 3); assert.equal(original.clips.length, 1);
  close(timelineDuration(next.clips), 10);
  const frozen = next.clips.find((clip) => clip.id === result.clipId);
  assert.equal(frozen.playback.freeze.at, 5); assert.equal(frozen.volume, 0);
  assert.equal(next.clips[0].outPoint, 5); assert.equal(next.clips[2].inPoint, 5);
  assert.equal(next.assets, original.assets); assert.equal(next.overlays[0].start, 6);
  assert.deepEqual(next.beatMarkers, [1, 2, 6, 9]);
  assert.equal(next.captions[0].end, 6); assert.equal(isValidProject(next), true);
});

test("freeze insertion normalizes affected blends without adding unintended overlap time", () => {
  const original = project();
  original.clips = [{ ...base, transition: { type: "dissolve", duration: 2 } }, { ...base, id: "second" }];
  for (const [clipId, elapsed] of [["clip", 8], ["second", 0], ["second", 1], ["second", 4]]) {
    let id = 0;
    const result = insertFreezeFrame(original, clipId, elapsed, 2, () => `hold-${++id}`);
    close(timelineDuration(result.project.clips), timelineDuration(original.clips) + 2);
    assert.equal(isValidProject(result.project), true);
    assert.equal(original.clips[0].transition.type, "dissolve");
  }
});

test("playback, motion, word styling and beat metadata survive portable backups", async () => {
  const original = changeClipPlayback(project(), "clip", { ramp: { from: .5, to: 2 } });
  original.clips[0].motion = { picture: [{ time: 0, x: .2, scale: 1, opacity: 0 }, { time: 2, x: .8, scale: 2, opacity: 1, easing: "ease-in-out" }] };
  original.subtitleStyle = { karaoke: true, highlightColor: "#ffaa00" };
  const restored = await restoreProjectArchive(await createProjectArchive(original));
  for (const key of ["clips", "captions", "subtitleStyle", "beatMarkers", "branding"]) assert.deepEqual(restored[key], original[key]);
  assert.equal(await restored.assets[0].blob.text(), "source-media");
});

test("saved projects reject invalid playback, motion, words and beat arrays", () => {
  const original = project();
  for (const playback of [{ rate: 0 }, { rate: Infinity }, { ramp: { from: 1, to: 9 } }, { freeze: { at: 12, duration: 2 } }, { freeze: { at: 4, duration: .01 } }, { rate: 1, ramp: { from: 1, to: 2 } }]) assert.equal(isValidProject({ ...original, clips: [{ ...base, playback }] }), false);
  for (const keys of [[{ time: -1 }], [{ time: 1 }, { time: 1 }], [{ time: 0, scale: 9 }], Array.from({ length: 121 }, (_, time) => ({ time }))]) assert.equal(isValidProject({ ...original, clips: [{ ...base, motion: { picture: keys } }] }), false);
  for (const beatMarkers of [[1, 1], [2, 1], [NaN], [-1]]) assert.equal(isValidProject({ ...original, beatMarkers }), false);
  assert.equal(isValidProject({ ...original, captions: [{ ...original.captions[0], words: [{ text: "wrong", start: 2, end: 3 }] }] }), false);
  assert.throws(() => changeClipPlayback(original, "clip", { rate: 8 }));
});

test("an explicit queue crop overrides moving picture transforms while retaining title motion and opacity", () => {
  const original = project();
  original.clips[0].motion = { picture: [{ time: 0, x: 0, scale: 2, opacity: .5 }, { time: 2, x: 1, scale: 3 }], title: [{ time: 0, x: 0 }, { time: 2, x: 1 }] };
  const next = createExportVariant(original, { aspect: "9:16", fit: "cover", resolution: 720, format: "webm", framing: { x: .4, y: .6, scale: 1.2 } });
  assert.deepEqual(next.clips[0].framing, { x: .4, y: .6, scale: 1.2 });
  assert.equal(next.clips[0].motion.picture[0].x, undefined);
  assert.equal(next.clips[0].motion.picture[0].opacity, .5);
  assert.deepEqual(next.clips[0].motion.title, original.clips[0].motion.title);
  assert.equal(original.clips[0].motion.picture[0].x, 0);
});
