import test from "node:test";
import assert from "node:assert/strict";
import { createProject, clipDuration, isValidProject } from "../lib/editor/model.ts";
import { importTypeScript } from "./helpers/load-typescript.mjs";
const { editMultitrackItem, multitrackRows, multitrackBounds, multitrackSnapPoints } = await importTypeScript(new URL("../lib/editor/multitrack.ts", import.meta.url));
const target = { kind: "overlay", id: "voice" };

function project() {
  const video = { id: "video", name: "source.webm", blob: new Blob(["video"]), duration: 10, width: 320, height: 180, type: "video/webm" };
  const audio = { ...video, id: "audio", name: "voice.wav", width: 0, height: 0, kind: "audio", type: "audio/wav" };
  return { ...createProject("Tracks"), assets: [video, audio], clips: [{ id: "main", assetId: "video", name: "Main", inPoint: 0, outPoint: 8, volume: 1 }], overlays: [{ id: "voice", assetId: "audio", name: "Voice", start: 2, inPoint: 1, outPoint: 4, volume: .7, audio: { role: "voice" } }, { id: "pip", assetId: "video", name: "PIP", start: 1, inPoint: 0, outPoint: 2, volume: 0, x: .7, y: .1, width: .2 }], captions: [{ id: "first", start: .5, end: 2.5, text: "Hello world", words: [{ text: "Hello", start: .5, end: 1.5 }, { text: "world", start: 1.5, end: 2.5 }] }, { id: "second", start: 1, end: 2, text: "Overlap" }, { id: "third", start: 3, end: 4, text: "Later" }], beatMarkers: [1.25, 2.25, 3.25] };
}

test("audio/video retain separate rows and caption packing never hides overlapping cues", () => {
  const rows = multitrackRows(project());
  assert.deepEqual(rows.map((row) => row.kind), ["audio", "video", "caption", "caption"]);
  assert.deepEqual(rows[2].items.map((item) => item.id), ["first", "third"]);
  assert.deepEqual(rows[3].items.map((item) => item.id), ["second"]);
});

test("moving layers stays within playback and preserves original media and all layer settings", () => {
  const original = project();
  const late = editMultitrackItem(original, target, "move", 100);
  assert.deepEqual(multitrackBounds(late, target), { start: 5, end: 8 });
  assert.equal(late.assets, original.assets); assert.equal(late.clips, original.clips);
  assert.deepEqual(late.overlays[0].audio, original.overlays[0].audio);
  const early = editMultitrackItem(original, target, "move", -100);
  assert.deepEqual(multitrackBounds(early, target), { start: 0, end: 3 });
  assert.equal(original.overlays[0].start, 2); assert(isValidProject(late));
});

test("layer trim keeps the opposite edge fixed and obeys file/playback/minimum bounds", () => {
  const original = project();
  const inward = editMultitrackItem(original, target, "in", 1);
  assert.equal(inward.overlays[0].inPoint, 2);
  assert.deepEqual(multitrackBounds(inward, target), { start: 3, end: 5 });
  const extended = editMultitrackItem(original, target, "in", -100);
  assert.equal(extended.overlays[0].inPoint, 0);
  assert.deepEqual(multitrackBounds(extended, target), { start: 1, end: 5 });
  const end = editMultitrackItem(original, target, "out", 100);
  assert.deepEqual(multitrackBounds(end, target), { start: 2, end: 8 });
  const tiny = editMultitrackItem(original, target, "out", -100);
  assert(Math.abs(clipDuration(tiny.overlays[0]) - .1) < 1e-6); assert(isValidProject(tiny));
});

test("caption moves/edge edits shift or clip word clocks and remain valid undo snapshots", () => {
  const original = project(), caption = { kind: "caption", id: "first" };
  const moved = editMultitrackItem(original, caption, "move", 2);
  assert.deepEqual(moved.captions[0].words.map(({ start, end }) => [start, end]), [[2.5, 3.5], [3.5, 4.5]]);
  const trimmed = editMultitrackItem(original, caption, "in", 1.2);
  assert.equal(trimmed.captions[0].text, "world");
  assert.deepEqual(trimmed.captions[0].words, [{ text: "world", start: 1.7, end: 2.5 }]);
  assert(isValidProject(trimmed)); assert.equal(original.captions[0].text, "Hello world");
});

test("speed/freeze layers use output-time trim while retaining source mapping", () => {
  const fast = project(); fast.overlays[0] = { ...fast.overlays[0], start: 1, inPoint: 0, outPoint: 4, playback: { rate: 2 } };
  const trimmed = editMultitrackItem(fast, target, "in", .5);
  assert.equal(trimmed.overlays[0].inPoint, 1); assert.equal(trimmed.overlays[0].start, 1.5);
  assert(Math.abs(clipDuration(trimmed.overlays[0]) - 1.5) < 1e-6);
  const freeze = project(); freeze.overlays[0].playback = { freeze: { at: 2, duration: 4 } };
  const held = editMultitrackItem(freeze, target, "out", -1);
  assert.equal(clipDuration(held.overlays[0]), 3); assert.equal(held.overlays[0].playback.freeze.at, 2);
});

test("snap points share cuts, beats, playhead and other rows; invalid/no-op edits retain identity", () => {
  const original = project(), points = multitrackSnapPoints(original, target, .75);
  for (const point of [0, 8, .75, 1.25, 2.25, 3.25, .5, 2.5, 1, 3]) assert(points.includes(point));
  assert(!points.includes(5));
  assert.equal(editMultitrackItem(original, target, "move", 0), original);
  assert.equal(editMultitrackItem(original, target, "move", NaN), original);
  assert.equal(editMultitrackItem(original, { kind: "caption", id: "missing" }, "move", 1), original);
});
