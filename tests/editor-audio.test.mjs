import test from "node:test";
import assert from "node:assert/strict";
import { importTypeScript } from "./helpers/load-typescript.mjs";
const { resolveClipAudio, getClipAudioGain, buildVoiceCues, voiceActivityAt, getTimelineAudioGain, summarizeAudio, DUCKED_MUSIC_GAIN } = await importTypeScript(new URL("../lib/editor/audio.ts", import.meta.url));

const clip = { id: "music", assetId: "song", name: "Music", inPoint: 2, outPoint: 12, volume: 0.8 };

test("legacy audio stays unchanged while invalid transient settings normalize safely", () => {
  assert.deepEqual(resolveClipAudio(clip), { fadeIn: 0, fadeOut: 0, role: "original", ducking: false });
  assert.equal(getClipAudioGain(clip, 5), 0.8);
  assert.deepEqual(resolveClipAudio({ ...clip, audio: { fadeIn: Infinity, fadeOut: -4, role: "unknown", ducking: 1 } }), { fadeIn: 0, fadeOut: 0, role: "original", ducking: false });
  for (const time of [NaN, Infinity, 1.9, 12, 13]) assert.equal(getClipAudioGain(clip, time), 0);
});

test("audio fades use source in/out bounds and overlap by their minimum envelope", () => {
  const faded = { ...clip, audio: { fadeIn: 2, fadeOut: 4 } };
  assert.equal(getClipAudioGain(faded, 2), 0);
  assert.equal(getClipAudioGain(faded, 3), 0.4);
  assert.equal(getClipAudioGain(faded, 7), 0.8);
  assert.equal(getClipAudioGain(faded, 10), 0.4);
  const short = { ...clip, outPoint: 3, audio: { fadeIn: 10, fadeOut: 10 } };
  assert.equal(getClipAudioGain(short, 2.5), 0.4);
  assert.equal(clip.audio, undefined);
});

test("marked voice cues preserve sequential clip offsets and absolute layer starts", () => {
  const voice = { ...clip, id: "voice", audio: { role: "voice" }, inPoint: 1, outPoint: 4 };
  const cues = buildVoiceCues([clip, voice], [{ ...voice, id: "layer", start: 2 }, { ...voice, id: "silent", volume: 0, start: 1 }]);
  assert.deepEqual(cues.map(({ clip, start, end }) => [clip.id, start, end]), [["voice", 10, 13], ["layer", 2, 5]]);
});

test("music ducks only around another audible marked voice and keeps manual gain/fades", () => {
  const music = { ...clip, audio: { role: "music", ducking: true, fadeIn: 2 } };
  const voice = { ...clip, id: "voice", assetId: "speech", inPoint: 0, outPoint: 2, volume: 1, audio: { role: "voice" } };
  const cues = buildVoiceCues([], [{ ...voice, start: 1 }]);
  assert.equal(getTimelineAudioGain(music, 3, 0.5, cues), 0.4);
  assert(Math.abs(getTimelineAudioGain(music, 3, 1.5, cues) - 0.4 * DUCKED_MUSIC_GAIN) < 1e-9);
  assert.equal(getTimelineAudioGain(music, 3, 3, cues), 0.4);
  assert.equal(getTimelineAudioGain({ ...music, audio: { role: "music", ducking: false } }, 3, 1.5, cues), 0.8);
  assert.equal(getTimelineAudioGain(voice, 1, 1.5, [{ clip: voice, start: 1, end: 3 }]), 1);
});

test("decoded voice silence releases ducking and a short energy hold avoids pumping", () => {
  const analysis = { duration: 2, peaks: [], rmsStep: 0.05, rms: Array(40).fill(0) };
  analysis.rms[10] = 0.1;
  assert.equal(voiceActivityAt(analysis, 0.1), 0);
  assert.equal(voiceActivityAt(analysis, 0.5), 1);
  assert.equal(voiceActivityAt(analysis, 0.65), 1);
  assert.equal(voiceActivityAt(analysis, 1), 0);
  assert.equal(voiceActivityAt(null, 0.5), 1);
  const voice = { ...clip, id: "voice", assetId: "speech", inPoint: 0, outPoint: 2, volume: 1, audio: { role: "voice" } };
  const cues = buildVoiceCues([], [{ ...voice, start: 0 }]);
  const music = { ...clip, audio: { role: "music", ducking: true } };
  assert.equal(getTimelineAudioGain(music, 4, 0.1, cues, () => analysis), 0.8);
  assert(Math.abs(getTimelineAudioGain(music, 4, 0.5, cues, () => analysis) - 0.8 * DUCKED_MUSIC_GAIN) < 1e-9);
});

test("waveform summaries preserve stereo energy without phase cancellation or retained PCM", () => {
  const left = Float32Array.from({ length: 8000 }, (_, index) => index < 4000 ? 0 : 0.5);
  const right = Float32Array.from(left, (sample) => -sample);
  const result = summarizeAudio([left, right], 8000, 100);
  assert.equal(result.duration, 1);
  assert.equal(result.peaks.length, 100);
  assert.equal(result.rms.length, 20);
  assert(result.peaks.slice(0, 50).every((value) => value === 0));
  assert(result.peaks.slice(50).every((value) => value === 0.5));
  assert(result.rms.slice(10).every((value) => value === 0.5));
  left.fill(0); right.fill(0);
  assert.equal(result.peaks[99], 0.5);
  assert.deepEqual(summarizeAudio([], 0), { duration: 0, peaks: [], rms: [], rmsStep: 0.05 });
});
