import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../lib/editor/subtitles.ts", import.meta.url), "utf8");
const javascript = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { parseSrt, serializeSrt, validateSubtitleCues, validateSubtitleStyle, drawSubtitles, resolveSubtitleSafeArea, MAX_SRT_BYTES, MAX_SUBTITLE_CUES } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);

test("SRT import/export preserves Persian, multiline text and milliseconds in timeline order", () => {
  const cues = parseSrt("\uFEFF2\r\n00:00:03,250 --> 00:00:05,125\r\nسلام دنیا\r\nخط دوم\r\n\r\n1\r\n00:00:00,000 --> 00:00:01,500\r\nA story / قصه\r\n");
  assert.deepEqual(cues.map(({ start, end, text }) => ({ start, end, text })), [{ start: 0, end: 1.5, text: "A story / قصه" }, { start: 3.25, end: 5.125, text: "سلام دنیا\nخط دوم" }]);
  assert.equal(new Set(cues.map(cue => cue.id)).size, 2);
  assert.equal(validateSubtitleCues(cues), true);
  const restored = parseSrt(serializeSrt(cues));
  assert.deepEqual(restored.map(({ start, end, text }) => ({ start, end, text })), cues.map(({ start, end, text }) => ({ start, end, text })));
});

test("SRT parser fails closed on malformed cues, reversed/invalid times and oversized input", () => {
  for (const input of ["", "not srt", "00:00:00,000 --> 00:00:01,000\nNo number", "1\n00:00:00,000 --> 00:00:00,000\nEmpty duration", "1\n00:60:00,000 --> 01:01:00,000\nBad minutes", "1\n24:00:00,000 --> 24:00:01,000\nToo late", "1\n00:00:02,000 --> 00:00:01,000\nReverse", "1\n00:00:00,000 --> 00:00:01,000\n", "1\n00:00:00,000 --> 00:00:01,000\n" + "x".repeat(1001)]) assert.throws(() => parseSrt(input), { code: "invalid-srt" });
  assert.throws(() => parseSrt("x".repeat(MAX_SRT_BYTES + 1)), { code: "too-large" });
  assert.throws(() => parseSrt("س".repeat(MAX_SRT_BYTES / 2 + 1)), { code: "too-large" });
  assert.throws(() => parseSrt(Array.from({ length: MAX_SUBTITLE_CUES + 1 }, (_, index) => `${index + 1}\n00:00:00,000 --> 00:00:01,000\nA`).join("\n\n")), { code: "too-large" });
});

test("subtitle validation rejects duplicate IDs, unsafe styles and invalid data", () => {
  const cue = { id: "one", start: 0, end: 1, text: "Hello" };
  assert.equal(validateSubtitleCues([cue, { ...cue }]), false);
  for (const patch of [{ start: NaN }, { start: -1 }, { end: Infinity }, { text: " " }, { id: "" }]) assert.equal(validateSubtitleCues([{ ...cue, ...patch }]), false);
  assert.throws(() => serializeSrt([{ ...cue, end: 0 }]), { code: "invalid-cues" });
  assert.equal(validateSubtitleStyle({ fontFamily: "Tahoma", color: "#fF0", fontSize: 0.04, position: "bottom", background: false }), true);
  assert.equal(validateSubtitleStyle({ safeArea: "short-video" }), true);
  for (const style of [{ fontFamily: "url(evil)" }, { color: "red" }, { fontSize: NaN }, { fontSize: 0.5 }, { background: "true" }, { position: "left" }, { safeArea: "instagram-private-api" }]) assert.equal(validateSubtitleStyle(style), false);
});

test("portrait safe-area presets reserve wider platform margins while landscape keeps the general layout", () => {
  const standard = resolveSubtitleSafeArea("standard", 360, 640);
  const shorts = resolveSubtitleSafeArea("short-video", 360, 640);
  const story = resolveSubtitleSafeArea("story", 360, 640);
  assert(shorts.bottom > story.bottom && story.bottom > standard.bottom);
  assert(shorts.top > story.top && story.top > standard.top);
  assert(shorts.maxWidth < story.maxWidth && story.maxWidth < standard.maxWidth);
  assert.deepEqual(resolveSubtitleSafeArea("short-video", 640, 360), resolveSubtitleSafeArea("standard", 640, 360));
});

test("SRT rounding retains a positive interval and supports the 24-hour end boundary", () => {
  const cues = [{ id: "tiny", start: 0.0009, end: 0.00095, text: "A" }, { id: "end", start: 86399.9999, end: 86400, text: "B" }];
  const restored = parseSrt(serializeSrt(cues));
  assert(restored.every(cue => cue.end > cue.start));
  assert.equal(restored.at(-1).end, 86400);
  assert.equal(serializeSrt([]), "");
});

function drawingContext() {
  const calls = [];
  let state;
  const context = {
    direction: "ltr", filter: "blur(2px)", globalAlpha: 0.2,
    save() { state = { direction: this.direction, filter: this.filter, globalAlpha: this.globalAlpha }; },
    restore() { Object.assign(this, state); },
    measureText(text) { return { width: Array.from(text).length * 9 }; },
    fillRect(...args) { calls.push({ kind: "background", args }); },
    strokeText(text, x, y, maxWidth) { calls.push({ kind: "stroke", text, x, y, maxWidth }); },
    fillText(text, x, y, maxWidth) { calls.push({ kind: "text", text, x, y, maxWidth, direction: this.direction, font: this.font, color: this.fillStyle, alpha: this.globalAlpha }); },
  };
  return { context, calls };
}

test("shared subtitle renderer uses timeline bounds, RTL wrapping, styles and canvas isolation", () => {
  const { context, calls } = drawingContext();
  const cues = [{ id: "fa", start: 1, end: 2, text: "سلام به دنیا\nیک خط دیگر" }];
  drawSubtitles(context, cues, { fontFamily: "Tahoma", color: "#fff0a8", fontSize: 0.06, background: true, position: "bottom" }, 1.5, 400, 200);
  const text = calls.filter(call => call.kind === "text");
  assert.equal(text.length, 2); assert(text.every(call => call.direction === "rtl" && call.font.includes('"Tahoma"') && call.color === "#fff0a8" && call.alpha === 1));
  assert(calls.some(call => call.kind === "background"));
  assert.equal(context.direction, "ltr"); assert.equal(context.filter, "blur(2px)"); assert.equal(context.globalAlpha, 0.2);
  const count = calls.length;
  drawSubtitles(context, cues, {}, 2, 400, 200);
  drawSubtitles(context, cues, {}, 1.5, 0, 200);
  assert.equal(calls.length, count);
});

test("short-video caption placement moves Persian subtitles above common portrait app controls", () => {
  const { context: standardContext, calls: standardCalls } = drawingContext();
  const { context: socialContext, calls: socialCalls } = drawingContext();
  const cues = [{ id: "fa", start: 0, end: 2, text: "سلام به دنیا" }];
  drawSubtitles(standardContext, cues, { position: "bottom", safeArea: "standard" }, 1, 360, 640);
  drawSubtitles(socialContext, cues, { position: "bottom", safeArea: "short-video" }, 1, 360, 640);
  const standardText = standardCalls.find((call) => call.kind === "text");
  const socialText = socialCalls.find((call) => call.kind === "text");
  assert(socialText.y < standardText.y);
  assert(socialText.maxWidth < standardText.maxWidth);
  assert.equal(socialText.direction, "rtl");
});
