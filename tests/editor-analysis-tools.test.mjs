import test from "node:test";
import assert from "node:assert/strict";
import { importTypeScript } from "./helpers/load-typescript.mjs";

const model = await importTypeScript(new URL("../lib/editor/model.ts", import.meta.url));
const ripple = await importTypeScript(new URL("../lib/editor/ripple-edit.ts", import.meta.url));
const tools = await importTypeScript(new URL("../lib/editor/analysis-tools.ts", import.meta.url));
const audio = await importTypeScript(new URL("../lib/editor/audio.ts", import.meta.url));
const trim = await importTypeScript(new URL("../lib/editor/timeline-edit.ts", import.meta.url));

function project() {
  const value = model.createProject("Audio tools");
  value.assets = [{ id: "video", name: "source.webm", blob: new Blob(["video"], { type: "video/webm" }), type: "video/webm", duration: 20, width: 320, height: 180 }, { id: "music", name: "music.wav", blob: new Blob(["audio"], { type: "audio/wav" }), type: "audio/wav", duration: 20, width: 0, height: 0, kind: "audio" }];
  value.clips = [{ id: "a", assetId: "video", name: "First", inPoint: 0, outPoint: 10, volume: 1 }, { id: "b", assetId: "video", name: "Second", inPoint: 10, outPoint: 16, volume: 1 }];
  return value;
}

test("ripple removals merge overlaps and reject out-of-range or nonfinite input", () => {
  const ranges = [{ start: 3, end: 5 }, { start: 1, end: 4 }, { start: 5, end: 6 }];
  assert.deepEqual(ripple.normalizeRemovalRanges(ranges, 10), [{ start: 1, end: 6 }]);
  assert.equal(ranges[0].start, 3);
  for (const range of [{ start: -1, end: 1 }, { start: 1, end: 1 }, { start: 1, end: 11 }, { start: NaN, end: 5 }]) assert.throws(() => ripple.normalizeRemovalRanges([range], 10), ripple.RippleEditError);
});

test("ripple surgery preserves original blobs and retimes/splits clips, captions, layers and beats", () => {
  const value = project();
  value.overlays = [{ ...value.clips[0], id: "music-layer", assetId: "music", start: 2 }];
  value.captions = [{ id: "caption", start: 1, end: 9, text: "Keep these words" }];
  value.beatMarkers = [.5, 3, 4, 8, 14];
  let id = 0;
  const edited = ripple.rippleDelete(value, [{ start: 3, end: 5 }, { start: 8, end: 9 }], () => `split-${++id}`);
  assert.equal(model.timelineDuration(edited.clips), 13);
  assert.deepEqual(edited.clips.map((clip) => [clip.inPoint, clip.outPoint]), [[0, 3], [5, 8], [9, 10], [10, 16]]);
  assert.deepEqual(edited.overlays.map((clip) => [clip.start, clip.inPoint, clip.outPoint]), [[2, 0, 1], [3, 3, 6], [6, 7, 10]]);
  assert.deepEqual(edited.captions.map((cue) => [cue.start, cue.end, cue.text]), [[1, 3, "Keep these words"], [3, 6, "Keep these words"]]);
  assert.deepEqual(edited.beatMarkers, [.5, 11]);
  assert.equal(edited.assets, value.assets); assert.equal(edited.assets[0].blob, value.assets[0].blob);
  assert.equal(value.clips.length, 2); assert.equal(value.captions.length, 1); assert(model.isValidProject(edited));
});

test("adjoining blends become midpoint hard cuts without changing intended ripple duration", () => {
  const value = project();
  value.clips = [{ ...value.clips[0], outPoint: 6, transition: { type: "dissolve", duration: 2 } }, { ...value.clips[1], inPoint: 6, outPoint: 12 }];
  assert.equal(model.timelineDuration(value.clips), 10);
  const edited = ripple.rippleDelete(value, [{ start: 1, end: 2 }]);
  assert.equal(model.timelineDuration(edited.clips), 9);
  assert(edited.clips.every((clip) => !clip.transition));
  assert.deepEqual(edited.clips.map((clip) => [clip.inPoint, clip.outPoint]), [[0, 1], [2, 5], [7, 12]]);
});

test("blend constraint propagation and unaffected transitions preserve exact duration", () => {
  const value = project();
  value.clips = [
    { ...value.clips[0], outPoint: 2, transition: { type: "dip-black", duration: 1 } },
    { ...value.clips[1], inPoint: 2, outPoint: 4, transition: { type: "dissolve", duration: 1 } },
    { ...value.clips[0], id: "c", inPoint: 4, outPoint: 8 },
    { ...value.clips[0], id: "d", inPoint: 8, outPoint: 12, transition: { type: "slide-left", duration: .5 } },
    { ...value.clips[0], id: "e", inPoint: 12, outPoint: 16 },
  ];
  const before = model.timelineDuration(value.clips), edited = ripple.rippleDelete(value, [{ start: 0, end: .3 }]);
  assert(Math.abs(model.timelineDuration(edited.clips) - (before - .3)) < 1e-6);
  assert.equal(edited.clips.find((clip) => clip.id === "d").transition.type, "slide-left");
  assert.equal(edited.clips.find((clip) => clip.id === "b").transition, undefined);
});

test("tiny retained video/layer pieces fail closed; removing the whole timeline keeps sources", () => {
  const value = project();
  assert.throws(() => ripple.rippleDelete(value, [{ start: .05, end: 1 }]), (error) => error.code === "tiny-remainder");
  assert.equal(value.clips.length, 2);
  const empty = ripple.rippleDelete(value, [{ start: 0, end: 16 }]);
  assert.equal(empty.clips.length, 0); assert.equal(empty.assets, value.assets); assert(model.isValidProject(empty));
});

test("ripple slicing and audio-source ranges respect constant speed, ramps and deliberate freeze frames", () => {
  for (const playback of [{ rate: 2 }, { ramp: { from: .5, to: 2 } }, { freeze: { at: 2, duration: 5 } }]) {
    const value = project(); value.clips = [{ ...value.clips[0], playback }];
    const before = model.clipDuration(value.clips[0]), sourceAtTwo = model.sourceAtClipTime(value.clips[0], 2);
    const edited = ripple.rippleDelete(value, [{ start: 1, end: 2 }]);
    assert(Math.abs(model.timelineDuration(edited.clips) - (before - 1)) < 1e-6);
    assert(Math.abs(model.sourceAtClipTime(edited.clips[1], 0) - sourceAtTwo) < 1e-6);
    if (playback.freeze) {
      assert.equal(edited.clips[0].playback.freeze.duration, 1);
      assert.deepEqual(tools.sourceRangesToTimeline(value.clips[0], 0, [{ start: 1, end: 3 }]), []);
      assert.deepEqual(tools.sourceBeatsToTimeline(value.clips[0], 0, [{ time: 2, strength: 1 }], 5), []);
    } else {
      const from = model.sourceAtClipTime(value.clips[0], 1), to = model.sourceAtClipTime(value.clips[0], 2);
      const mapped = tools.sourceRangesToTimeline(value.clips[0], 3, [{ start: from, end: to }]);
      assert(Math.abs(mapped[0].start - 4) < 1e-6); assert(Math.abs(mapped[0].end - 5) < 1e-6);
      assert.deepEqual(tools.sourceBeatsToTimeline(value.clips[0], 3, [{ time: from, strength: .5 }], 20), [4]);
    }
  }
});

test("timed caption words split and retime with their colors and retained text", () => {
  const value = project();
  value.captions = [{ id: "words", start: 0, end: 4, text: "Hello local video editor", words: [
    { text: "Hello", start: 0, end: 1 }, { text: "local", start: 1, end: 2, color: "#ff0000" }, { text: "video", start: 2, end: 3 }, { text: "editor", start: 3, end: 4 },
  ] }];
  const edited = ripple.rippleDelete(value, [{ start: 1, end: 2 }]);
  assert.deepEqual(edited.captions.map((cue) => cue.text), ["Hello", "video editor"]);
  assert.deepEqual(edited.captions[1].words.map((word) => [word.start, word.end]), [[1, 2], [2, 3]]);
  assert(model.isValidProject(edited));
});

test("logo timeline keys ripple and collapsed gaps retain their right boundary value", () => {
  const value = project(); value.branding = { keyframes: [{ time: 0, x: 0 }, { time: 4, x: .4 }, { time: 10, x: 1 }] };
  const edited = ripple.rippleDelete(value, [{ start: 2, end: 4 }]);
  assert.deepEqual(edited.branding.keyframes.map((key) => [key.time, key.x]), [[0, 0], [2, .4], [8, 1]]);
  assert(model.isValidProject(edited));
});

test("output-time audio fades and voice cue durations honor speed while frozen voices are silent", () => {
  const base = project().clips[0], fast = { ...base, playback: { rate: 2 }, audio: { fadeIn: 1, role: "voice" } };
  assert.equal(audio.getClipAudioGain(fast, 1), .5);
  assert.deepEqual(audio.buildVoiceCues([], [{ ...fast, start: 3 }]).map((cue) => [cue.start, cue.end]), [[3, 8]]);
  const frozen = { ...fast, playback: { freeze: { at: 2, duration: 3 } } };
  assert.equal(audio.getClipAudioGain(frozen, 2), 0); assert.deepEqual(audio.buildVoiceCues([frozen]), []);
});

test("timeline trims interpret deltas as output seconds for rates, ramps and freezes", () => {
  const base = { ...project().clips[0], inPoint: 2, outPoint: 10, playback: { rate: 2 } };
  assert.equal(trim.trimTimelineClip(base, "in", .5, 20).inPoint, 3);
  assert.equal(trim.trimTimelineClip(base, "out", .5, 20).outPoint, 11);
  const ramped = { ...base, playback: { ramp: { from: .5, to: 2 } } };
  const before = model.clipDuration(ramped), cut = trim.trimTimelineClip(ramped, "in", 1, 20), extended = trim.trimTimelineClip(ramped, "out", 1, 20);
  assert(Math.abs(model.clipDuration(cut) - (before - 1)) < 1e-6);
  assert(Math.abs(model.sourceAtClipTime(cut, 0) - model.sourceAtClipTime(ramped, 1)) < 1e-6);
  assert(Math.abs(model.clipDuration(extended) - (before + 1)) < 1e-6);
  const frozen = { ...base, playback: { freeze: { at: 3, duration: 4 } } };
  assert.equal(model.clipDuration(trim.trimTimelineClip(frozen, "in", 1, 20)), 3);
  assert.equal(model.clipDuration(trim.trimTimelineClip(frozen, "out", 1, 20)), 5);
});

test("real PCM energy finds bounded silence and preserves requested padding", () => {
  const rate = 1000, signal = Float32Array.from({ length: 4000 }, (_, index) => index >= 1000 && index < 2500 ? .0001 : Math.sin(index * 2 * Math.PI * 100 / rate) * .1);
  const envelope = tools.summarizeToolAudio([signal], rate);
  const ranges = tools.findSilences(envelope, { thresholdDb: -40, minimumDuration: .5, padding: .1 });
  assert.equal(ranges.length, 1); assert(Math.abs(ranges[0].start - 1.1) < .001); assert(Math.abs(ranges[0].end - 2.4) < .001);
  const antiphase = tools.summarizeToolAudio([signal, Float32Array.from(signal, (sample) => -sample)], rate);
  assert.deepEqual(tools.findSilences(antiphase, { thresholdDb: -40, minimumDuration: .5, padding: .1 }), ranges);
  assert.throws(() => tools.summarizeToolAudio([new Float32Array([NaN])], rate), tools.AudioToolError);
});

test("onset detection follows real pulse energy rather than inventing beats in a steady tone", () => {
  const rate = 1000, pulseTimes = [.5, 1, 1.5, 2, 2.5];
  const pulse = Float32Array.from({ length: 3000 }, (_, index) => {
    const time = index / rate, onset = pulseTimes.find((at) => time >= at && time < at + .08);
    return onset === undefined ? 0 : Math.sin(index * Math.PI / 2) * .5 * Math.exp(-(time - onset) * 25);
  });
  const beats = tools.detectBeatCandidates(tools.summarizeToolAudio([pulse], rate));
  assert.equal(beats.length, pulseTimes.length);
  beats.forEach((beat, index) => assert(Math.abs(beat.time - pulseTimes[index]) <= .02));
  const tone = Float32Array.from({ length: 3000 }, (_, index) => Math.sin(index * Math.PI / 2) * .1);
  assert.deepEqual(tools.detectBeatCandidates(tools.summarizeToolAudio([tone], rate)), []);
});

test("manual BPM grids are explicit, offset and bounded; malformed analysis settings fail closed", () => {
  assert.deepEqual(tools.manualBeatGrid(2.2, 120, .2), [.2, .7, 1.2, 1.7]);
  for (const args of [[900, 300, 0], [3, NaN, 0], [3, 120, -1], [3, 120, 3]]) assert.throws(() => tools.manualBeatGrid(...args), tools.AudioToolError);
  assert.throws(() => tools.findSilences({ duration: 1, step: .02, energy: [NaN] }, { thresholdDb: -40, minimumDuration: .5, padding: .1 }), tools.AudioToolError);
});

test("filler suggestions stay conservative and use word timing when available", () => {
  const cues = [
    { id: "isolated-en", start: .5, end: .8, text: "Um…" },
    { id: "mixed", start: 1, end: 2, text: "Um, I think so." },
    { id: "aligned", start: 2, end: 3, text: "Uh, we can start.", words: [
      { text: "Uh,", start: 2.1, end: 2.28 }, { text: "we", start: 2.3, end: 2.42 }, { text: "can", start: 2.43, end: 2.6 }, { text: "start.", start: 2.62, end: 2.9 },
    ] },
    { id: "isolated-fa", start: 3.5, end: 3.8, text: "اِم،" },
  ];
  assert.deepEqual(tools.suggestFillerRanges(cues, 4), [
    { start: .5, end: .8 },
    { start: 2.06, end: 2.32 },
    { start: 3.5, end: 3.8 },
  ]);
  assert.throws(() => tools.suggestFillerRanges(cues, 4, -1), tools.AudioToolError);
});

test("source analysis cancellation before decode never allocates a context", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "AudioContext"); let contexts = 0, finishRead;
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: class { constructor() { contexts++; } } });
  t.after(() => { if (descriptor) Object.defineProperty(globalThis, "AudioContext", descriptor); else delete globalThis.AudioContext; });
  const blob = { size: 10, arrayBuffer: () => new Promise((resolve) => { finishRead = resolve; }) };
  const abort = new AbortController(), pending = tools.analyzeToolAudio({ blob, duration: 1 }, abort.signal);
  abort.abort(); await assert.rejects(pending, { name: "AbortError" }); finishRead(new ArrayBuffer(10));
  assert.equal(contexts, 0);
});

test("cancelling in-flight audio decoding closes the context and consumes a late decoder failure", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "AudioContext"); let started, rejectDecode, closed = 0;
  const decoding = new Promise((resolve) => { started = resolve; });
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: class {
    state = "running";
    decodeAudioData() { started(); return new Promise((_resolve, reject) => { rejectDecode = reject; }); }
    async close() { this.state = "closed"; closed++; }
  } });
  t.after(() => { if (descriptor) Object.defineProperty(globalThis, "AudioContext", descriptor); else delete globalThis.AudioContext; });
  const abort = new AbortController(), pending = tools.analyzeToolAudio({ blob: new Blob(["source"]), duration: 1 }, abort.signal);
  await decoding; abort.abort(); await assert.rejects(pending, { name: "AbortError" }); rejectDecode(new Error("Closed decoder"));
  await new Promise((resolve) => setImmediate(resolve)); assert.equal(closed, 1);
});
