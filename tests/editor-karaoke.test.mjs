import test from "node:test";
import assert from "node:assert/strict";
import { importTypeScript } from "./helpers/load-typescript.mjs";
const { splitCueWords, retimeSubtitleCue, validateSubtitleCues, validateSubtitleStyle, drawSubtitles, parseSrt, serializeSrt } = await importTypeScript(new URL("../lib/editor/subtitles.ts", import.meta.url));

const cue = { id: "fa", start: 1, end: 4, text: "سلام دنیای من" };

test("equal splitting is explicit approximate timing with absolute bounds and preserved Persian text", () => {
  const words = splitCueWords(cue);
  assert.deepEqual(words, [{ text: "سلام", start: 1, end: 2 }, { text: "دنیای", start: 2, end: 3 }, { text: "من", start: 3, end: 4 }]);
  assert(validateSubtitleCues([{ ...cue, words }]));
  assert.equal(cue.words, undefined);
  assert.throws(() => splitCueWords({ ...cue, text: "a ".repeat(201) }), /invalid-cues/);
  assert.throws(() => splitCueWords({ ...cue, end: 1 }), /invalid-cues/);
});

test("word timing validation rejects mismatched, overlapping, outside and unsafe metadata", () => {
  const words = splitCueWords(cue);
  for (const invalid of [[], words.slice(1), [{ ...words[0], start: 0 }, ...words.slice(1)], [{ ...words[0], end: 2.1 }, ...words.slice(1)], [...words.slice(0, 2), { ...words[2], end: 5 }], [{ ...words[0], color: "red" }, ...words.slice(1)], [{ ...words[0], end: NaN }, ...words.slice(1)]]) assert.equal(validateSubtitleCues([{ ...cue, words: invalid }]), false);
  assert(validateSubtitleStyle({ karaoke: true, highlightColor: "#0f0" }));
  assert.equal(validateSubtitleStyle({ karaoke: "true" }), false);
  assert.equal(validateSubtitleStyle({ highlightColor: "url(evil)" }), false);
});

test("caption moves shift word clocks and trims clamp/remove words without stale text", () => {
  const original = { ...cue, words: splitCueWords(cue) };
  const moved = retimeSubtitleCue(original, 3, 6, true);
  assert.deepEqual(moved.words.map(({ start, end }) => [start, end]), [[3, 4], [4, 5], [5, 6]]);
  const trimmed = retimeSubtitleCue(original, 2.5, 3.5);
  assert.equal(trimmed.text, "دنیای من");
  assert.deepEqual(trimmed.words.map(({ start, end }) => [start, end]), [[2.5, 3], [3, 3.5]]);
  assert(validateSubtitleCues([trimmed]));
  assert.deepEqual(original.words.map(({ start, end }) => [start, end]), [[1, 2], [2, 3], [3, 4]]);
  assert.equal(retimeSubtitleCue(original, 1, 4), original);
});

function drawingContext() {
  const calls = [], states = [];
  const context = {
    direction: "ltr", fillStyle: "#fff", filter: "blur(2px)", globalAlpha: .3,
    save() { states.push({ direction: this.direction, fillStyle: this.fillStyle, filter: this.filter, globalAlpha: this.globalAlpha }); },
    restore() { Object.assign(this, states.pop()); },
    measureText(text) { return { width: Array.from(text).length * 10 }; },
    fillRect() {}, strokeText() {}, beginPath() {}, clip() {},
    rect(x, y, width, height) { calls.push({ kind: "clip", x, y, width, height }); },
    fillText(text) { calls.push({ kind: "text", text, direction: this.direction, color: this.fillStyle }); },
  };
  return { context, calls };
}

test("karaoke paints complete shaped RTL lines and clips only the current word with its color", () => {
  const timed = { ...cue, words: splitCueWords(cue) };
  timed.words[0].color = "#00ff00";
  const first = drawingContext();
  drawSubtitles(first.context, [timed], { karaoke: true, highlightColor: "#00aaff" }, 1.5, 600, 300);
  assert.deepEqual(first.calls.filter((call) => call.kind === "text").map(({ text, direction, color }) => ({ text, direction, color })), [{ text: cue.text, direction: "rtl", color: "#ffffff" }, { text: cue.text, direction: "rtl", color: "#00ff00" }]);
  const last = drawingContext();
  drawSubtitles(last.context, [timed], { karaoke: true, highlightColor: "#00aaff" }, 3.5, 600, 300);
  assert.equal(last.calls.filter((call) => call.kind === "text").at(-1).color, "#00aaff");
  assert(first.calls.find((call) => call.kind === "clip").x > last.calls.find((call) => call.kind === "clip").x);
  assert.equal(first.context.direction, "ltr"); assert.equal(first.context.filter, "blur(2px)"); assert.equal(first.context.globalAlpha, .3);
  const plain = drawingContext(); drawSubtitles(plain.context, [timed], { karaoke: false }, 1.5, 600, 300);
  assert.equal(plain.calls.filter((call) => call.kind === "text").length, 1);
});

test("standard SRT intentionally retains cue text/times and omits karaoke metadata", () => {
  const original = { ...cue, words: splitCueWords(cue) };
  const restored = parseSrt(serializeSrt([original]));
  assert.equal(restored[0].text, cue.text); assert.equal(restored[0].start, cue.start); assert.equal(restored[0].end, cue.end);
  assert.equal(restored[0].words, undefined);
});
