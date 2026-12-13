import test from "node:test";
import assert from "node:assert/strict";
import { importTypeScript } from "./helpers/load-typescript.mjs";
const { timelineBoundaries, snapTimelineTime, reorderTimelineClip, reorderIndexAtTime, trimTimelineClip } = await importTypeScript(new URL("../lib/editor/timeline-edit.ts", import.meta.url));

const clips = [
  { id: "a", assetId: "video", name: "A", inPoint: 2, outPoint: 4, volume: 0.6, appearance: { title: "عنوان" } },
  { id: "b", assetId: "video", name: "B", inPoint: 5, outPoint: 15, volume: 1 },
  { id: "c", assetId: "video", name: "C", inPoint: 1, outPoint: 3, volume: 1 },
];

test("timeline snapping uses cumulative cuts, not source time", () => {
  assert.deepEqual(timelineBoundaries(clips), [0, 2, 12, 14]);
  assert.deepEqual(timelineBoundaries([]), [0]);
  assert.deepEqual(snapTimelineTime(2.04, [...timelineBoundaries(clips), 7], 0.08), { time: 2, snapped: true });
  assert.deepEqual(snapTimelineTime(7.02, [...timelineBoundaries(clips), 7], 0.08), { time: 7, snapped: true });
  assert.deepEqual(snapTimelineTime(5, timelineBoundaries(clips), 0.08), { time: 5, snapped: false });
});

test("snapping ignores invalid points and resolves equal distances consistently", () => {
  assert.deepEqual(snapTimelineTime(1, [NaN, -1, Infinity, 1.1, 0.9], 0.1), { time: 0.9, snapped: true });
  assert.deepEqual(snapTimelineTime(1, [1], -1), { time: 1, snapped: false });
  assert.equal(snapTimelineTime(NaN, [0], 1).snapped, false);
});

test("drag slot changes follow neighboring centers without immediately moving unequal clips", () => {
  assert.equal(reorderIndexAtTime(clips, "b", 7), 1);
  assert.equal(reorderIndexAtTime(clips, "b", 12.9), 1);
  assert.equal(reorderIndexAtTime(clips, "b", 13), 2);
  assert.equal(reorderIndexAtTime(clips, "b", 0.5), 0);
  assert.equal(reorderIndexAtTime(clips, "missing", 7), -1);
});

test("drag reorder preserves clip identities and metadata and handles out-of-range drops", () => {
  const moved = reorderTimelineClip(clips, "b", 2);
  assert.deepEqual(moved.map((clip) => clip.id), ["a", "c", "b"]);
  assert.equal(moved[2], clips[1]);
  assert.equal(moved[0].appearance, clips[0].appearance);
  assert.deepEqual(clips.map((clip) => clip.id), ["a", "b", "c"]);
  assert.equal(reorderTimelineClip(clips, "b", 1), clips);
  assert.equal(reorderTimelineClip(clips, "missing", 1), clips);
  assert.equal(reorderTimelineClip(clips, "b", NaN), clips);
  assert.equal(reorderTimelineClip(clips, "b", 0.5), clips);
  assert.deepEqual(reorderTimelineClip(clips, "b", 100).map((clip) => clip.id), ["a", "c", "b"]);
});

test("edge trims clamp to the source and maintain a minimum clip duration", () => {
  const clip = clips[0];
  assert.equal(trimTimelineClip(clip, "in", -100, 20).inPoint, 0);
  assert.equal(trimTimelineClip(clip, "out", 100, 20).outPoint, 20);
  assert(Math.abs(trimTimelineClip(clip, "in", 100, 20).inPoint - 3.9) < 1e-9);
  assert(Math.abs(trimTimelineClip(clip, "out", -100, 20).outPoint - 2.1) < 1e-9);
  assert.equal(trimTimelineClip(clip, "out", 1, 20).appearance, clip.appearance);
  assert.equal(clip.outPoint, 4);
});

test("trimming keeps exact floating source bounds and refuses invalid movement", () => {
  const clip = { ...clips[0], inPoint: 0.2, outPoint: 0.5 };
  const shortest = trimTimelineClip(clip, "in", 100, 0.555555);
  assert(shortest.outPoint - shortest.inPoint >= 0.1 - 1e-9);
  assert.equal(trimTimelineClip(clip, "out", 100, 0.555555).outPoint, 0.555555);
  assert.equal(trimTimelineClip(clip, "in", NaN, 20), clip);
  assert.equal(trimTimelineClip(clip, "out", 1, Infinity), clip);
  assert.equal(trimTimelineClip(clip, "out", 0, 20), clip);
});
