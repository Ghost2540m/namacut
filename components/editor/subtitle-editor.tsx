"use client";

import { useEffect, useRef, useState } from "react";
import type { EditorProject, SubtitleCue, SubtitleStyle, SubtitleWord } from "@/lib/editor/model";
import { DEFAULT_SUBTITLE_STYLE, MAX_CUE_TEXT, MAX_SRT_BYTES, MAX_SUBTITLE_CUES, parseSrt, retimeSubtitleCue, serializeSrt, splitCueWords, SUBTITLE_FONTS, SubtitleError, validateSubtitleCues } from "@/lib/editor/subtitles";
import "./subtitle-editor.css";

type Props = { project: EditorProject; fa: boolean; disabled: boolean; playhead: number; onChange: (project: EditorProject) => void; onSeek: (time: number) => void };
const PAGE_SIZE = 20;
const pickerColor = (value: string) => value.length === 4 ? `#${value.slice(1).split("").map((digit) => digit + digit).join("")}` : value;

function WordRow({ word, index, label, fa, disabled, highlightColor, onSave }: { word: SubtitleWord; index: number; label: string; fa: boolean; disabled: boolean; highlightColor: string; onSave: (word: SubtitleWord) => boolean }) {
  const [draft, setDraft] = useState({ source: word, text: word.text, start: String(word.start), end: String(word.end), color: word.color });
  const [error, setError] = useState(false);
  if (draft.source !== word) setDraft({ source: word, text: word.text, start: String(word.start), end: String(word.end), color: word.color });
  const name = `${label} ${fa ? "کلمه" : "word"} ${index + 1}`;
  const changed = draft.text !== word.text || draft.start !== String(word.start) || draft.end !== String(word.end) || draft.color !== word.color;
  return <div className="editor-word-row" role="group" aria-label={name}>
    <label>{fa ? "کلمه" : "Word"}<input aria-label={`${name} ${fa ? "متن" : "text"}`} type="text" dir="auto" maxLength={MAX_CUE_TEXT} value={draft.text} disabled={disabled} onChange={(event) => setDraft({ ...draft, text: event.target.value })}/></label>
    <label>{fa ? "شروع" : "Start"}<input aria-label={`${name} ${fa ? "شروع" : "start"}`} type="number" step={.001} dir="ltr" value={draft.start} disabled={disabled} onChange={(event) => setDraft({ ...draft, start: event.target.value })}/></label>
    <label>{fa ? "پایان" : "End"}<input aria-label={`${name} ${fa ? "پایان" : "end"}`} type="number" step={.001} dir="ltr" value={draft.end} disabled={disabled} onChange={(event) => setDraft({ ...draft, end: event.target.value })}/></label>
    <label>{fa ? "رنگ تأکید" : "Emphasis"}<input aria-label={`${name} ${fa ? "رنگ تأکید" : "emphasis color"}`} type="color" value={pickerColor(draft.color || highlightColor)} disabled={disabled} onChange={(event) => setDraft({ ...draft, color: event.target.value })}/></label>
    <div className="editor-word-actions"><button type="button" className="editor-button" disabled={disabled || !changed} onClick={() => {
      const next = { ...word, text: draft.text.trim(), start: Number(draft.start), end: Number(draft.end), color: draft.color };
      setError(!draft.start.trim() || !draft.end.trim() || !onSave(next));
    }}>{fa ? `ذخیرهٔ کلمه ${index + 1}` : `Save word ${index + 1}`}</button>{word.color && <button type="button" className="editor-button" disabled={disabled} onClick={() => onSave({ ...word, color: undefined })}>{fa ? "رنگ عمومی" : "Use highlight color"}</button>}</div>
    {error && <p className="editor-subtitle-error" role="alert">{fa ? "متن و زمان معتبر داخل همین زیرنویس وارد کن؛ زمان کلمات نباید هم‌پوشانی داشته باشد." : "Enter text and valid times inside this subtitle. Word times must not overlap."}</p>}
  </div>;
}

function WordTimings({ cue, label, fa, disabled, highlightColor, onSave }: { cue: SubtitleCue; label: string; fa: boolean; disabled: boolean; highlightColor: string; onSave: (cue: SubtitleCue) => void }) {
  const [open, setOpen] = useState(false), [page, setPage] = useState(0);
  const words = cue.words || [], current = Math.min(page, Math.max(0, Math.ceil(words.length / 12) - 1));
  return <details className="editor-word-timings" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary onKeyDown={(event) => { if (event.key === " " || event.key === "Enter") event.stopPropagation(); }}>{fa ? "ویرایش زمان‌بندی کلمات" : "Edit word timing"} · {words.length}</summary>
    {open && <><p>{fa ? "زمان‌ها برحسب ثانیه روی تایم‌لاین‌اند. اصلاح کلمه متن کامل را هم به‌روز می‌کند." : "Times are absolute timeline seconds. Editing a word also updates the subtitle text."}</p>{words.slice(current * 12, (current + 1) * 12).map((word, index) => <WordRow key={current * 12 + index} word={word} index={current * 12 + index} label={label} fa={fa} disabled={disabled} highlightColor={highlightColor} onSave={(next) => {
      const changedWords = words.map((item, at) => at === current * 12 + index ? next : item);
      const updated = { ...cue, text: changedWords.map((item) => item.text.trim()).join(" "), words: changedWords };
      if (!validateSubtitleCues([updated])) return false;
      onSave(updated); return true;
    }}/>)}{words.length > 12 && <nav className="editor-word-actions" aria-label={fa ? "صفحه‌های کلمات" : "Word pages"}><button type="button" className="editor-button" disabled={disabled || !current} onClick={() => setPage(current - 1)}>{fa ? "قبلی" : "Previous words"}</button><span dir="ltr">{current + 1} / {Math.ceil(words.length / 12)}</span><button type="button" className="editor-button" disabled={disabled || (current + 1) * 12 >= words.length} onClick={() => setPage(current + 1)}>{fa ? "بعدی" : "Next words"}</button></nav>}</>}
  </details>;
}

function CueRow({ cue, index, fa, disabled, highlightColor, onSave, onDelete, onSeek }: {
  cue: SubtitleCue; index: number; fa: boolean; disabled: boolean;
  highlightColor: string;
  onSave: (cue: SubtitleCue) => void; onDelete: () => void; onSeek: () => void;
}) {
  const [draft, setDraft] = useState({ source: cue, start: String(cue.start), end: String(cue.end), text: cue.text });
  const [error, setError] = useState(false);
  const [wordError, setWordError] = useState(false);
  if (draft.source !== cue) setDraft({ source: cue, start: String(cue.start), end: String(cue.end), text: cue.text });
  const label = fa ? `زیرنویس ${index + 1}` : `Subtitle ${index + 1}`;
  const errorId = `subtitle-error-${cue.id}`;
  const changed = draft.start !== String(cue.start) || draft.end !== String(cue.end) || draft.text !== cue.text;
  return <form className="editor-subtitle-row" aria-label={label} onSubmit={(event) => {
    event.preventDefault();
    const start = Number(draft.start), end = Number(draft.end);
    if (!draft.start.trim() || !draft.end.trim() || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > 86400 || !draft.text.trim()) { setError(true); return; }
    try {
      const next = retimeSubtitleCue(cue, start, end, Math.abs((end - start) - (cue.end - cue.start)) < .000001);
      setError(false); onSave(draft.text !== cue.text ? { ...next, text: draft.text, words: undefined } : next);
    } catch { setError(true); }
  }}>
    <div className="editor-subtitle-row-head"><button type="button" className="editor-button" disabled={disabled} onClick={onSeek}>{fa ? "رفتن به" : "Go to"} {index + 1}</button><span dir="ltr">{cue.start.toFixed(2)} – {cue.end.toFixed(2)} s</span><button type="button" className="editor-button editor-danger" disabled={disabled} onClick={onDelete} aria-label={`${fa ? "حذف" : "Delete"} ${label}`}>{fa ? "حذف" : "Delete"}</button></div>
    <div className="editor-subtitle-time-fields"><label>{fa ? "شروع (ثانیه)" : "Start (seconds)"}<input aria-label={`${label} ${fa ? "شروع" : "start"}`} type="number" min={0} max={86399.999} step={0.001} dir="ltr" value={draft.start} disabled={disabled} onChange={(event) => setDraft({ ...draft, start: event.target.value })} aria-invalid={error || undefined} aria-describedby={error ? errorId : undefined}/></label><label>{fa ? "پایان (ثانیه)" : "End (seconds)"}<input aria-label={`${label} ${fa ? "پایان" : "end"}`} type="number" min={0.001} max={86400} step={0.001} dir="ltr" value={draft.end} disabled={disabled} onChange={(event) => setDraft({ ...draft, end: event.target.value })} aria-invalid={error || undefined} aria-describedby={error ? errorId : undefined}/></label></div>
    <label>{fa ? "متن زیرنویس" : "Subtitle text"}<textarea aria-label={`${label} ${fa ? "متن" : "text"}`} dir="auto" rows={2} maxLength={MAX_CUE_TEXT} value={draft.text} disabled={disabled} onChange={(event) => setDraft({ ...draft, text: event.target.value })} aria-invalid={error || undefined} aria-describedby={error ? errorId : undefined}/></label>
    {cue.words && draft.text !== cue.text && <p className="editor-subtitle-hint">{fa ? "ذخیرهٔ متن جدید، زمان‌بندی کلمات قبلی را پاک می‌کند؛ دوباره تقسیم یا تنظیم کن." : "Saving changed text clears its old word timing. Split or time the new words again."}</p>}
    {error && <p className="editor-subtitle-error" id={errorId} role="alert">{fa ? "متن را بنویس؛ شروع باید صفر یا بیشتر و پایان بعد از شروع و حداکثر ۸۶۴۰۰ ثانیه باشد." : "Enter text, a nonnegative start, and an end after the start and no later than 86400 seconds."}</p>}
    <button type="submit" className="editor-button" disabled={disabled || !changed}>{fa ? "ذخیرهٔ این زیرنویس" : "Save this subtitle"}</button>
    <div className="editor-word-actions"><button type="button" className="editor-button" disabled={disabled || changed} onClick={() => {
      try { onSave({ ...cue, words: splitCueWords(cue) }); setWordError(false); } catch { setWordError(true); }
    }}>{fa ? "تقسیم تقریبی زمان بین کلمات" : "Split words with approximate timing"}</button>{cue.words && <button type="button" className="editor-button" disabled={disabled} onClick={() => onSave({ ...cue, words: undefined })}>{fa ? "حذف زمان‌بندی کلمات" : "Clear word timing"}</button>}</div>
    <p className="editor-subtitle-hint">{fa ? "تقسیم مساوی، زمان‌بندی تقریبی می‌سازد؛ آن را با گفتار تنظیم کن. هر زیرنویس حداکثر ۲۰۰ کلمه دارد." : "Equal splitting gives approximate timing. Adjust it to match speech. Up to 200 timed words per subtitle."}</p>
    {wordError && <p className="editor-subtitle-error" role="alert">{fa ? "متن را کوتاه‌تر کن؛ حداکثر ۲۰۰ کلمه با بازهٔ زمانی مثبت لازم است." : "Use at most 200 words and a positive time range."}</p>}
    {cue.words && <WordTimings cue={cue} label={label} fa={fa} disabled={disabled} highlightColor={highlightColor} onSave={onSave}/>}
  </form>;
}

export function SubtitleEditor({ project, fa, disabled, playhead, onChange, onSeek }: Props) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const [page, setPage] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(project);
  const mounted = useRef(false);
  useEffect(() => { latest.current = project; }, [project]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const cues = project.captions || [];
  const style = { ...DEFAULT_SUBTITLE_STYLE, ...project.subtitleStyle };
  const pages = Math.max(1, Math.ceil(cues.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const busy = disabled || importing;

  function patchStyle(patch: Partial<SubtitleStyle>) { onChange({ ...project, subtitleStyle: { ...style, ...patch } }); }
  async function importFile(file: File | undefined) {
    if (!file || busy) return;
    setError(""); setMessage("");
    if (file.size > MAX_SRT_BYTES) { setError(fa ? "فایل SRT باید حداکثر یک مگابایت باشد." : "The SRT file must be no larger than 1 MiB."); return; }
    const projectId = project.id;
    setImporting(true);
    try {
      const imported = parseSrt(await file.text());
      if (!mounted.current || latest.current.id !== projectId) return;
      if (latest.current.captions?.length && !window.confirm(fa ? "زیرنویس‌های فعلی با محتوای این فایل جایگزین شوند؟" : "Replace the current subtitles with this file?")) return;
      onChange({ ...latest.current, captions: imported }); setPage(0);
      setMessage(fa ? `${imported.length.toLocaleString("fa-IR")} زیرنویس وارد شد.` : `Imported ${imported.length} subtitles.`);
    } catch (reason) {
      if (mounted.current && latest.current.id === projectId) setError(reason instanceof SubtitleError && reason.code === "too-large" ? (fa ? "فایل یا تعداد زیرنویس‌ها بیش از حد مجاز است؛ حداکثر ۲۰۰۰ مورد." : "The file or cue count exceeds the limit of 2000 subtitles.") : (fa ? "فایل SRT معتبر نیست. شماره، زمان شروع و پایان و متن هر بخش را بررسی کن؛ زیرنویس‌های فعلی حفظ شدند." : "Invalid SRT. Check each cue's number, timestamps and text. Your current subtitles are unchanged."));
    } finally { if (mounted.current) setImporting(false); }
  }
  function downloadSrt() {
    const blob = new Blob(["\uFEFF", serializeSrt(cues)], { type: "application/x-subrip;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a"); link.href = url; link.download = `${project.name.replace(/[^\p{L}\p{N}_ -]/gu, "").trim() || "namacut"}.srt`;
    document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    setMessage(fa ? "دانلود فایل SRT آغاز شد." : "SRT download started.");
  }

  return <details className="editor-subtitles" open>
    <summary><span>{fa ? "زیرنویس فارسی و SRT" : "Subtitles & SRT"}</span><span dir="ltr">{cues.length.toLocaleString(fa ? "fa-IR" : "en-US")} / 2000</span></summary>
    <div className="editor-subtitle-content">
      <p className="editor-subtitle-hint">{fa ? "زیرنویس را دستی بنویس یا SRT وارد کن؛ در خروجی ویدیو روی تصویر قرار می‌گیرد. برای تبدیل گفتار از بخش زیرنویس خودکار استفاده کن. زیرنویس‌های بیرون از طول تایم‌لاین در خروجی دیده نمی‌شوند." : "Write subtitles or import SRT. They are burned into video exports. Use Automatic subtitles to transcribe speech locally. Cues outside the main timeline are not exported."}</p>
      <div className="editor-subtitle-actions"><button className="editor-button" disabled={busy} onClick={() => input.current?.click()}>{importing ? (fa ? "در حال خواندن…" : "Reading…") : (fa ? "واردکردن SRT" : "Import SRT")}</button><input ref={input} type="file" accept=".srt,application/x-subrip,text/plain" hidden aria-label={fa ? "فایل زیرنویس SRT" : "SRT subtitle file"} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void importFile(file); }}/><button className="editor-button" disabled={busy || !cues.length} onClick={downloadSrt}>{fa ? "دانلود SRT" : "Download SRT"}</button><button className="editor-button editor-primary" disabled={busy || cues.length >= MAX_SUBTITLE_CUES} onClick={() => {
        const start = Math.max(0, Math.min(86399, Number.isFinite(playhead) ? playhead : 0));
        onChange({ ...project, captions: [...cues, { id: crypto.randomUUID(), start, end: Math.min(86400, start + 3), text: fa ? "متن زیرنویس" : "Subtitle text" }] });
        setPage(Math.floor(cues.length / PAGE_SIZE));
      }}>{fa ? "افزودن در نشانگر" : "Add at playhead"}</button></div>
      {error && <p className="editor-subtitle-error" role="alert">{error}</p>}
      {message && <p className="editor-subtitle-status" role="status">{message}</p>}
      <fieldset className="editor-subtitle-style" disabled={busy}><legend>{fa ? "ظاهر زیرنویس" : "Subtitle style"}</legend>
        <label>{fa ? "قالب آماده" : "Style preset"}<select aria-label={fa ? "قالب زیرنویس" : "Subtitle preset"} defaultValue="" onChange={(event) => {
          if (event.target.value === "classic") patchStyle({ fontFamily: "Tahoma", fontSize: 0.045, color: "#ffffff", background: true, position: "bottom", safeArea: "standard" });
          else if (event.target.value === "bold") patchStyle({ fontFamily: "Arial", fontSize: 0.065, color: "#fff0a8", background: true, position: "center", safeArea: "standard" });
          else if (event.target.value === "minimal") patchStyle({ fontFamily: "Vazirmatn", fontSize: 0.035, color: "#ffffff", background: false, position: "bottom", safeArea: "standard" });
          else if (event.target.value === "persian-social") patchStyle({ fontFamily: "Vazirmatn", fontSize: 0.052, color: "#ffffff", background: true, position: "bottom", safeArea: "short-video", persianTextPolish: true });
          event.target.value = "";
        }}><option value="">{fa ? "انتخاب قالب…" : "Choose preset…"}</option><option value="classic">{fa ? "خوانا" : "Readable"}</option><option value="bold">{fa ? "درشت و برجسته" : "Bold"}</option><option value="minimal">{fa ? "مینیمال" : "Minimal"}</option><option value="persian-social">{fa ? "فارسی برای ویدیوی عمودی" : "Persian short video"}</option></select></label>
        <label>{fa ? "فونت" : "Font"}<select aria-label={fa ? "فونت زیرنویس" : "Subtitle font"} value={style.fontFamily} onChange={(event) => patchStyle({ fontFamily: event.target.value as SubtitleStyle["fontFamily"] })}>{SUBTITLE_FONTS.map((font) => <option key={font} value={font}>{font}</option>)}</select></label>
        <label>{fa ? "اندازهٔ نسبی" : "Relative size"}<input aria-label={fa ? "اندازهٔ زیرنویس" : "Subtitle size"} dir="ltr" type="range" min={0.02} max={0.1} step={0.005} value={style.fontSize} onChange={(event) => patchStyle({ fontSize: Number(event.target.value) })}/></label>
        <label>{fa ? "جای زیرنویس" : "Position"}<select aria-label={fa ? "جای زیرنویس" : "Subtitle position"} value={style.position} onChange={(event) => patchStyle({ position: event.target.value as SubtitleStyle["position"] })}><option value="bottom">{fa ? "پایین" : "Bottom"}</option><option value="center">{fa ? "وسط" : "Center"}</option><option value="top">{fa ? "بالا" : "Top"}</option></select></label>
        <label>{fa ? "محدودهٔ امن زیرنویس" : "Subtitle safe area"}<select aria-label={fa ? "محدودهٔ امن زیرنویس" : "Subtitle safe area"} value={style.safeArea} onChange={(event) => patchStyle({ safeArea: event.target.value as SubtitleStyle["safeArea"] })}><option value="standard">{fa ? "عمومی" : "Standard"}</option><option value="short-video">{fa ? "ریلز، شورتز و تیک‌تاک" : "Reels, Shorts & TikTok"}</option><option value="story">{fa ? "استوری" : "Stories"}</option></select></label>
        <label className="editor-subtitle-check"><input type="checkbox" aria-label={fa ? "پرداخت فارسی زیرنویس‌ها" : "Polish Persian captions"} checked={style.persianTextPolish} onChange={(event) => patchStyle({ persianTextPolish: event.target.checked })}/>{fa ? "یکدست‌سازی نمایشی فارسی" : "Polish Persian display"}</label>
        <label>{fa ? "رنگ" : "Color"}<input aria-label={fa ? "رنگ زیرنویس" : "Subtitle color"} type="color" value={style.color.length === 4 ? `#${style.color.slice(1).split("").map((digit) => digit + digit).join("")}` : style.color} onChange={(event) => patchStyle({ color: event.target.value })}/></label>
        <label className="editor-subtitle-check"><input type="checkbox" checked={style.background} onChange={(event) => patchStyle({ background: event.target.checked })}/>{fa ? "پس‌زمینهٔ تیره" : "Dark background"}</label>
        <label className="editor-subtitle-check"><input type="checkbox" checked={style.karaoke} onChange={(event) => patchStyle({ karaoke: event.target.checked })}/>{fa ? "تأکید کلمه‌به‌کلمه" : "Word highlighting"}</label>
        <label>{fa ? "رنگ تأکید کلمه" : "Word highlight color"}<input aria-label={fa ? "رنگ تأکید کلمه" : "Word highlight color"} type="color" value={pickerColor(style.highlightColor)} onChange={(event) => patchStyle({ highlightColor: event.target.value })}/></label>
      </fieldset>
      <p className="editor-subtitle-hint">{fa ? "محدوده‌های امن با حاشیهٔ بیشتر در قاب عمودی، زیرنویس را از کنترل‌های رایج برنامه‌های اجتماعی دور نگه می‌دارند؛ جای دقیق رابط هر برنامه تغییر می‌کند، پس پیش‌نمایش را بررسی کن. یکدست‌سازی فارسی فقط روی تصویر خروجی نمایش داده می‌شود؛ متن پروژه و SRT تغییر نمی‌کنند." : "Safe-area presets add margins in portrait frames to keep captions clear of common social-app controls. App layouts vary, so review the preview. Persian polish affects rendered captions only; project text and SRT remain unchanged."}</p>
      <p className="editor-subtitle-hint">{fa ? "زمان‌بندی و رنگ کلمات در پروژه و پشتیبان آن می‌ماند؛ فایل استاندارد SRT فقط متن و زمان هر زیرنویس را نگه می‌دارد." : "Word timing and colors stay in the project and its backups. Standard SRT retains cue text and times only."}</p>
      <div className="editor-subtitle-list">{cues.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((cue, index) => <CueRow key={cue.id} cue={cue} index={currentPage * PAGE_SIZE + index} fa={fa} disabled={busy} highlightColor={style.highlightColor} onSave={(next) => onChange({ ...project, captions: cues.map((item) => item.id === cue.id ? next : item) })} onDelete={() => onChange({ ...project, captions: cues.filter((item) => item.id !== cue.id) })} onSeek={() => onSeek(cue.start)}/>)}</div>
      {pages > 1 && <nav className="editor-subtitle-pagination" aria-label={fa ? "صفحه‌های زیرنویس" : "Subtitle pages"}><button className="editor-button" disabled={busy || currentPage === 0} onClick={() => setPage(currentPage - 1)}>{fa ? "قبلی" : "Previous"}</button><span dir="ltr">{currentPage + 1} / {pages}</span><button className="editor-button" disabled={busy || currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>{fa ? "بعدی" : "Next"}</button></nav>}
    </div>
  </details>;
}
