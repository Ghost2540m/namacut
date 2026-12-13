import test from "node:test";
import assert from "node:assert/strict";
import { createProject, effectiveTransitionDuration, timelineEntries, timelineDuration, clipStartTime, clipAtTime, transitionAtTime, isValidProject, splitClip } from "../lib/editor/model.ts";
import { importTypeScript } from "./helpers/load-typescript.mjs";
const { transitionWeights, getTransitionBaseGain } = await importTypeScript(new URL("../lib/editor/transitions.ts", import.meta.url));
const { buildVoiceCues } = await importTypeScript(new URL("../lib/editor/audio.ts", import.meta.url));
const { timelineBoundaries } = await importTypeScript(new URL("../lib/editor/timeline-edit.ts", import.meta.url));
const { createTransitionPreview } = await importTypeScript(new URL("../lib/editor/transitions-preview.ts", import.meta.url));

const a = { id: "a", assetId: "video", name: "A", inPoint: 1, outPoint: 5, volume: .8, transition: { type: "dissolve", duration: 1 } };
const b = { ...a, id: "b", inPoint: 10, outPoint: 14, transition: undefined };

test("transition overlaps reduce duration without duplicating the incoming head", () => {
  assert.equal(timelineDuration([a, b]), 7);
  assert.deepEqual(timelineEntries([a, b]).map(({ start, end, overlap }) => [start, end, overlap]), [[0, 4, 1], [3, 7, 0]]);
  assert.equal(clipStartTime([a, b], 1), 3);
  assert.equal(clipAtTime([a, b], 3.5).clip.id, "a");
  assert.equal(clipAtTime([a, b], 4).clip.id, "b");
  assert.equal(clipAtTime([a, b], 4).sourceTime, 11);
  const blend = transitionAtTime([a, b], 3.5);
  assert.equal(blend.progress, .5); assert.equal(blend.incoming.clip.id, "b");
  assert.equal(transitionAtTime([a, b], 4), null);
});

test("overlaps clamp to half each neighbor and never make triple active sources", () => {
  const short = { ...a, outPoint: 1.2, transition: { type: "slide-left", duration: 5 } };
  assert(Math.abs(effectiveTransitionDuration(short, b) - .1) < 1e-9);
  const clips = [a, { ...a, id: "middle" }, b];
  for (let time = 0; time < timelineDuration(clips); time += .01) assert(timelineEntries(clips).filter((entry) => time >= entry.start && time < entry.end).length <= 2);
  assert.equal(effectiveTransitionDuration(a), 0);
});

test("sequential clips keep legacy duration and source-time behavior", () => {
  const straight = { ...a, transition: undefined };
  assert.equal(timelineDuration([straight, b]), 8);
  assert.equal(clipAtTime([straight, b], 4).sourceTime, 10);
  assert.equal(getTransitionBaseGain([straight, b], 3.8), 1);
});

test("audio dissolve and dip-black envelopes use the same bounded progress", () => {
  assert.deepEqual(transitionWeights("dissolve", .5), { outgoing: .5, incoming: .5 });
  assert.deepEqual(transitionWeights("slide-left", 2), { outgoing: 0, incoming: 1 });
  assert.deepEqual(transitionWeights("dip-black", .5), { outgoing: 0, incoming: 0 });
  assert.equal(getTransitionBaseGain([a, b], 3.75), .25);
});

test("voice activity windows and snapping starts use the overlap-aware timeline", () => {
  const clips = [a, { ...b, audio: { role: "voice" } }];
  assert.deepEqual(buildVoiceCues(clips).map(({ start, end }) => [start, end]), [[3, 7]]);
  assert.deepEqual(timelineBoundaries(clips), [0, 3, 7]);
});

test("split keeps outgoing transition on the second segment only", () => {
  const split = splitClip([a, b], "a", 3, "new");
  assert.equal(split[0].transition, undefined); assert.deepEqual(split[1].transition, a.transition);
  assert.equal(timelineDuration(split), 7);
});

test("saved transition settings reject unknown types and nonfinite/unbounded durations", () => {
  const project = { ...createProject(), assets: [{ id: "video", name: "source", blob: new Blob(["video"]), duration: 20, width: 320, height: 180, type: "video/webm" }], clips: [a, b] };
  assert.equal(isValidProject(project), true);
  for (const transition of [{ type: "unknown", duration: 1 }, { type: "dissolve", duration: NaN }, { type: "dissolve", duration: 0 }, { type: "dissolve", duration: 6 }]) assert.equal(isValidProject({ ...project, clips: [{ ...a, transition }, b] }), false);
});

test("incoming preview ducks for voice layers, mutes seeks and accepts interrupted playback", async () => {
  const previousDocument = globalThis.document;
  class Video extends EventTarget {
    style = {}; readyState = 2; currentTime = 0; seeking = false; paused = true; volume = 1;
    setAttribute() {} removeAttribute() {} load() {} remove() {}
    pause() { this.paused = true; }
    play() { return Promise.reject(new DOMException("Playback interrupted", "AbortError")); }
  }
  const video = new Video();
  globalThis.document = { createElement: (tag) => tag === "video" ? video : {}, body: { appendChild() {} } };
  const errors = [];
  const assets = [{ id: "video", blob: new Blob(["source"]) }];
  const incoming = { ...b, audio: { role: "music", ducking: true } };
  const voice = { ...b, id: "voice", start: 3, inPoint: 0, outPoint: 2, audio: { role: "voice" } };
  const preview = createTransitionPreview(assets, [a, incoming], (name) => errors.push(name), undefined, [voice]);
  try {
    preview.sync(3.5, true);
    assert(Math.abs(video.volume - .8 * .22 * .5) < 1e-9);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(errors, []);
    preview.sync(3.5, false); assert.equal(video.volume, 0); assert.equal(video.paused, true);
    video.seeking = true; preview.sync(3.5, true); assert.equal(video.volume, 0);
  } finally {
    preview.dispose();
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
  }
});
