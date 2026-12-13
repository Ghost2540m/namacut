import type { SubtitleCue, SubtitleStyle, SubtitleWord } from "./model";

export const MAX_SRT_BYTES = 1024 * 1024;
export const MAX_SUBTITLE_CUES = 2000;
export const MAX_CUE_TEXT = 1000;
export const MAX_SUBTITLE_WORDS = 200;
export const SUBTITLE_FONTS = ["Tahoma", "Arial", "Georgia", "Vazirmatn"] as const;
export const DEFAULT_SUBTITLE_STYLE: Required<SubtitleStyle> = {
  fontFamily: "Tahoma", fontSize: 0.045, color: "#ffffff", background: true, position: "bottom", safeArea: "standard", persianTextPolish: false, karaoke: false, highlightColor: "#ffd166",
};

/** Display-only Persian letter, digit and punctuation polish; source captions and SRT stay untouched. */
export function polishPersianCaption(text: string): string {
  if (!/[\p{Script=Arabic}]/u.test(text)) return text;
  const persianDigits = "۰۱۲۳۴۵۶۷۸۹";
  return text
    .replace(/ي|ى/gu, "ی")
    .replace(/ك/gu, "ک")
    .replace(/[0-9٠-٩]/gu, (digit) => persianDigits[digit >= "٠" && digit <= "٩" ? digit.charCodeAt(0) - 0x0660 : digit.charCodeAt(0) - 0x30])
    .replace(/([\p{Script=Arabic}][\p{M}]*)\?/gu, "$1؟")
    .replace(/([\p{Script=Arabic}][\p{M}]*)\s*,(?=\s*[\p{Script=Arabic}])/gu, "$1،")
    .replace(/([\p{Script=Arabic}][\p{M}]*)\s*;(?=\s*[\p{Script=Arabic}])/gu, "$1؛");
}

export class SubtitleError extends Error {
  constructor(public readonly code: "too-large" | "invalid-srt" | "invalid-cues") { super(code); this.name = "SubtitleError"; }
}

export function validateSubtitleStyle(value: unknown): value is SubtitleStyle {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const style = value as SubtitleStyle;
  return (style.fontFamily === undefined || SUBTITLE_FONTS.includes(style.fontFamily)) &&
    (style.fontSize === undefined || Number.isFinite(style.fontSize) && style.fontSize >= 0.02 && style.fontSize <= 0.1) &&
    (style.color === undefined || typeof style.color === "string" && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(style.color)) &&
    (style.background === undefined || typeof style.background === "boolean") &&
    (style.persianTextPolish === undefined || typeof style.persianTextPolish === "boolean") &&
    (style.karaoke === undefined || typeof style.karaoke === "boolean") &&
    (style.highlightColor === undefined || typeof style.highlightColor === "string" && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(style.highlightColor)) &&
    (style.position === undefined || ["top", "center", "bottom"].includes(style.position)) &&
    (style.safeArea === undefined || ["standard", "short-video", "story"].includes(style.safeArea));
}

export type SubtitleSafeArea = NonNullable<SubtitleStyle["safeArea"]>;

/** Conservative portrait-frame caption margins; platform UI can vary by app/version. */
export function resolveSubtitleSafeArea(safeArea: SubtitleSafeArea | undefined, width: number, height: number) {
  const standard = { maxWidth: width * 0.8, top: height * 0.08, bottom: height * 0.08 };
  if (!(width > 0 && height > width * 1.15)) return standard;
  if (safeArea === "short-video") return { maxWidth: width * 0.72, top: height * 0.16, bottom: height * 0.28 };
  if (safeArea === "story") return { maxWidth: width * 0.78, top: height * 0.13, bottom: height * 0.2 };
  return standard;
}

export function validateSubtitleCues(value: unknown): value is SubtitleCue[] {
  if (!Array.isArray(value) || value.length > MAX_SUBTITLE_CUES) return false;
  const ids = new Set<string>();
  return value.every((cue) => {
    if (!cue || typeof cue !== "object" || typeof cue.id !== "string" || !cue.id || cue.id.length > 128 || ids.has(cue.id) ||
      !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < 0 || cue.end <= cue.start || cue.end > 86400 ||
      typeof cue.text !== "string" || !cue.text.trim() || cue.text.length > MAX_CUE_TEXT) return false;
    if (!validateCueWords(cue)) return false;
    ids.add(cue.id); return true;
  });
}

const normalizedText = (text: string) => text.trim().replace(/\s+/gu, " ");

export function validateCueWords(cue: SubtitleCue): boolean {
  if (cue.words === undefined) return true;
  if (!Array.isArray(cue.words) || !cue.words.length || cue.words.length > MAX_SUBTITLE_WORDS) return false;
  let previous = cue.start;
  for (const word of cue.words) {
    if (!word || typeof word.text !== "string" || !word.text.trim() || word.text.length > MAX_CUE_TEXT ||
      !Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start < previous - .000001 || word.end - word.start < .000001 || word.start < cue.start - .000001 || word.end > cue.end + .000001 ||
      (word.color !== undefined && (typeof word.color !== "string" || !/^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(word.color)))) return false;
    previous = word.end;
  }
  return normalizedText(cue.words.map((word) => word.text.trim()).join(" ")) === normalizedText(cue.text);
}

/** Explicit editing fallback: equal word durations are approximate, never ASR alignment. */
export function splitCueWords(cue: SubtitleCue): SubtitleWord[] {
  const tokens = cue.text.trim().split(/\s+/u);
  if (!validateSubtitleCues([{ ...cue, words: undefined }]) || tokens.length > MAX_SUBTITLE_WORDS || (cue.end - cue.start) / tokens.length < .000001) throw new SubtitleError("invalid-cues");
  return tokens.map((text, index) => ({ text, start: cue.start + (cue.end - cue.start) * index / tokens.length, end: index + 1 === tokens.length ? cue.end : cue.start + (cue.end - cue.start) * (index + 1) / tokens.length }));
}

/** A move shifts absolute word times; a trim clips words and keeps their text consistent. */
export function retimeSubtitleCue(cue: SubtitleCue, start: number, end: number, move = false): SubtitleCue {
  if (![start, end].every(Number.isFinite) || start < 0 || end <= start || end > 86400) throw new SubtitleError("invalid-cues");
  if (start === cue.start && end === cue.end) return cue;
  if (!cue.words?.length) return { ...cue, start, end };
  if (move) {
    const delta = start - cue.start;
    const words = cue.words.map((word) => ({ ...word, start: word.start + delta, end: word.end + delta }));
    const next = { ...cue, start, end, words };
    if (!validateCueWords(next)) throw new SubtitleError("invalid-cues");
    return next;
  }
  const words = cue.words.map((word) => ({ ...word, start: Math.max(start, word.start), end: Math.min(end, word.end) })).filter((word) => word.end - word.start >= .000001);
  return { ...cue, start, end, text: words.length ? words.map((word) => word.text.trim()).join(" ") : cue.text, words: words.length ? words : undefined };
}

function readTimestamp(text: string): number {
  const match = /^(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(text);
  if (!match) throw new SubtitleError("invalid-srt");
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
}

/** Plain SRT only. HTML-like cue content remains literal canvas text. */
export function parseSrt(source: string): SubtitleCue[] {
  if (typeof source !== "string" || source.length > MAX_SRT_BYTES || new TextEncoder().encode(source).byteLength > MAX_SRT_BYTES) throw new SubtitleError("too-large");
  const normalized = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) throw new SubtitleError("invalid-srt");
  const blocks = normalized.split(/\n[ \t]*\n/);
  if (blocks.length > MAX_SUBTITLE_CUES) throw new SubtitleError("too-large");
  const cues = blocks.map((block) => {
    const lines = block.split("\n");
    if (!/^\d{1,9}$/.test(lines[0].trim()) || Number(lines[0]) < 1) throw new SubtitleError("invalid-srt");
    const time = /^(\d{2}:[0-5]\d:[0-5]\d[,.]\d{3})[ \t]+-->[ \t]+(\d{2}:[0-5]\d:[0-5]\d[,.]\d{3})$/.exec((lines[1] || "").trim());
    if (!time) throw new SubtitleError("invalid-srt");
    return { id: crypto.randomUUID(), start: readTimestamp(time[1]), end: readTimestamp(time[2]), text: lines.slice(2).join("\n").trim() };
  });
  if (!validateSubtitleCues(cues)) throw new SubtitleError("invalid-srt");
  return cues.sort((a, b) => a.start - b.start || a.end - b.end);
}

function timestamp(milliseconds: number): string {
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor(milliseconds / 60_000) % 60;
  const seconds = Math.floor(milliseconds / 1000) % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(milliseconds % 1000).padStart(3, "0")}`;
}

export function serializeSrt(cues: SubtitleCue[]): string {
  if (!validateSubtitleCues(cues)) throw new SubtitleError("invalid-cues");
  return [...cues].sort((a, b) => a.start - b.start || a.end - b.end).map((cue, index) => {
    const start = Math.floor(cue.start * 1000);
    const end = Math.max(start + 1, Math.round(cue.end * 1000));
    return `${index + 1}\r\n${timestamp(start)} --> ${timestamp(end)}\r\n${cue.text.replace(/\r\n?/g, "\n").split("\n").join("\r\n")}`;
  }).join("\r\n\r\n") + (cues.length ? "\r\n" : "");
}

function wrapText(context: CanvasRenderingContext2D, text: string, width: number) {
  const result: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/u)) {
      if (!word) continue;
      if (context.measureText(line ? `${line} ${word}` : word).width <= width) { line = line ? `${line} ${word}` : word; continue; }
      if (line) result.push(line);
      line = "";
      for (const character of Array.from(word)) {
        if (line && context.measureText(line + character).width > width) { result.push(line); line = character; }
        else line += character;
      }
    }
    if (line) result.push(line);
  }
  const lines = result.slice(0, 6);
  if (result.length > 6) {
    let last = lines[5];
    while (last && context.measureText(last + "…").width > width) last = Array.from(last).slice(0, -1).join("");
    lines[5] = last + "…";
  }
  return lines;
}

type WordRect = { x: number; width: number };
const wordRectCache = new Map<string, WordRect[]>();

/** DOM Range supplies bidi visual boxes; the complete canvas line keeps Arabic shaping intact. */
function wordRects(context: CanvasRenderingContext2D, line: string, from: number, to: number): WordRect[] {
  const measured = context.measureText(line).width;
  const key = `${context.font}|${context.direction}|${line}|${from}:${to}|${measured}`;
  const cached = wordRectCache.get(key);
  if (cached) return cached;
  let result: WordRect[] | undefined;
  if (typeof document !== "undefined" && document.body && document.createRange) {
    const span = document.createElement("span");
    span.style.cssText = "position:fixed;left:-100000px;top:0;white-space:pre;visibility:hidden;padding:0;border:0;margin:0;letter-spacing:normal;word-spacing:normal;text-transform:none;unicode-bidi:plaintext;";
    span.style.font = context.font; span.style.direction = context.direction;
    span.textContent = line; document.body.appendChild(span);
    try {
      const box = span.getBoundingClientRect();
      const range = document.createRange(); range.setStart(span.firstChild!, from); range.setEnd(span.firstChild!, to);
      if (box.width > 0) result = [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => ({ x: (rect.left - box.left) * measured / box.width, width: rect.width * measured / box.width }));
    } finally { span.remove(); }
  }
  if (!result?.length) {
    const prefix = context.measureText(line.slice(0, from)).width;
    const through = context.measureText(line.slice(0, to)).width;
    result = [{ x: context.direction === "rtl" ? measured - through : prefix, width: Math.max(0, through - prefix) }];
  }
  if (wordRectCache.size >= 256) wordRectCache.delete(wordRectCache.keys().next().value!);
  if (typeof document === "undefined" || document.fonts?.status !== "loading") wordRectCache.set(key, result);
  return result;
}

/** Called once, after picture layers, using the global timeline clock. */
export function drawSubtitles(context: CanvasRenderingContext2D, cues: SubtitleCue[] | undefined, style: SubtitleStyle | undefined, time: number, width: number, height: number): void {
  if (!cues?.length || !Number.isFinite(time) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  const active = cues.filter((cue) => time >= cue.start && time < cue.end).slice(0, 3);
  if (!active.length) return;
  const resolved = { ...DEFAULT_SUBTITLE_STYLE, ...(validateSubtitleStyle(style) ? style : {}) };
  context.save();
  try {
    context.filter = "none"; context.globalAlpha = 1;
    const size = Math.max(12, Math.min(120, height * resolved.fontSize));
    context.font = `600 ${size}px "${resolved.fontFamily}", "Tahoma", sans-serif`;
    context.textAlign = "center"; context.textBaseline = "middle";
    const safeArea = resolveSubtitleSafeArea(resolved.safeArea, width, height);
    const lines = active.flatMap((cue) => {
      let cursor = 0;
    const displayText = resolved.persianTextPolish ? polishPersianCaption(cue.text) : cue.text;
    const normalized = normalizedText(displayText);
      return wrapText(context, displayText, safeArea.maxWidth).map((text) => {
        const content = text.endsWith("…") ? text.slice(0, -1) : text;
        const from = Math.max(cursor, normalized.indexOf(content, cursor));
        cursor = from + content.length;
        return { text, cue, from, to: cursor };
      });
    }).slice(0, 6);
    const lineHeight = size * 1.45;
    const blockHeight = lines.length * lineHeight;
    const top = resolved.position === "top" ? Math.max(size, safeArea.top) : resolved.position === "center" ? (height - blockHeight) / 2 : Math.max(size, height - safeArea.bottom - blockHeight);
    context.lineJoin = "round"; context.lineWidth = Math.max(2, size * 0.07);
    lines.forEach(({ text: line, cue, from, to }, index) => {
      const y = top + (index + 0.5) * lineHeight;
      context.direction = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u.test(line) ? "rtl" : "ltr";
      if (resolved.background) {
        context.fillStyle = "rgba(0,0,0,0.75)";
        const textWidth = context.measureText(line).width;
        context.fillRect((width - textWidth) / 2 - size * 0.35, y - lineHeight / 2, textWidth + size * 0.7, lineHeight);
      }
      context.strokeStyle = "rgba(0,0,0,0.85)"; context.fillStyle = resolved.color;
      context.strokeText(line, width / 2, y, safeArea.maxWidth); context.fillText(line, width / 2, y, safeArea.maxWidth);
      if (resolved.karaoke && cue.words?.length && validateCueWords(cue)) {
        let position = 0;
        for (const word of cue.words) {
          const wordText = normalizedText(word.text), wordEnd = position + wordText.length;
          if (time >= word.start && time < word.end && position < to && wordEnd > from) {
            const begin = Math.max(position, from) - from, finish = Math.min(wordEnd, to) - from;
            const textWidth = context.measureText(line).width;
            context.save();
            try {
              context.beginPath();
              for (const rect of wordRects(context, line, begin, finish)) context.rect((width - textWidth) / 2 + rect.x, y - lineHeight / 2, rect.width, lineHeight);
              context.clip(); context.fillStyle = word.color || resolved.highlightColor;
              context.fillText(line, width / 2, y, width * 0.8);
            } finally { context.restore(); }
          }
          position = wordEnd + 1;
        }
      }
    });
  } finally { context.restore(); }
}
