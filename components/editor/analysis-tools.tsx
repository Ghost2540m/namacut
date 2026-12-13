"use client";

import { useEffect, useRef, useState } from "react";
import { clipStartTime, timelineDuration, type EditorProject, type SubtitleCue } from "@/lib/editor/model";
import { analyzeToolAudio, AudioToolError, detectBeatCandidates, findSilences, manualBeatGrid, MAX_BEAT_MARKERS, sourceBeatsToTimeline, sourceRangesToTimeline, suggestFillerRanges } from "@/lib/editor/analysis-tools";
import { normalizeRemovalRanges, rippleDelete, RippleEditError, type TimeRange } from "@/lib/editor/ripple-edit";
import "./advanced-tools.css";
import "./analysis-tools.css";

type Props = { project: EditorProject; fa: boolean; disabled: boolean; onBusyChange: (value: boolean) => void; onChange: (project: EditorProject) => void; onSeek: (time: number) => void; onPreviewRange: (start: number, end: number) => void };
type CutDraft = { project: EditorProject; kind: "silence" | "transcript" | "filler"; ranges: TimeRange[]; selected: number[] };
type BeatDraft = { project: EditorProject; mode: "detected" | "manual"; times: number[]; selected: number[] };
const seconds = (value: number) => `${value.toFixed(2)} s`;

export function AnalysisTools({ project, fa, disabled, onBusyChange, onChange, onSeek, onPreviewRange }: Props) {
  const [silenceChoice, setSilenceChoice] = useState(""), [beatChoice, setBeatChoice] = useState("");
  const [threshold, setThreshold] = useState("-40"), [minimum, setMinimum] = useState("0.5"), [padding, setPadding] = useState("0.1");
  const [sensitivity, setSensitivity] = useState("1.6"), [bpm, setBpm] = useState("120"), [offset, setOffset] = useState("0");
  const [working, setWorking] = useState<"silence" | "beats" | null>(null), [cutDraft, setCutDraft] = useState<CutDraft | null>(null), [beatDraft, setBeatDraft] = useState<BeatDraft | null>(null);
  const [selectedCues, setSelectedCues] = useState<string[]>([]), [edits, setEdits] = useState<Record<string, string>>({});
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const abort = useRef<AbortController | null>(null), mounted = useRef(false);
  const latest = useRef({ project, onBusyChange, onChange });
  useEffect(() => { latest.current = { project, onBusyChange, onChange }; }, [project, onBusyChange, onChange]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (abort.current) { abort.current.abort(); latest.current.onBusyChange(false); } }; }, []);
  useEffect(() => () => { abort.current?.abort(); }, [project.id]);
  const busy = disabled || working !== null, duration = timelineDuration(project.clips);
  const sources = [
    ...project.clips.map((clip, index) => ({ key: `main:${clip.id}`, clip, start: clipStartTime(project.clips, index), label: `${fa ? "کلیپ" : "Clip"} ${index + 1}: ${clip.name}` })),
    ...(project.overlays || []).map((clip, index) => ({ key: `layer:${clip.id}`, clip, start: clip.start, label: `${fa ? "لایه" : "Layer"} ${index + 1}: ${clip.name}` })),
  ];
  const silenceSource = sources.find((source) => source.key === silenceChoice) || sources.find((source) => source.clip.audio?.role === "voice") || sources[0];
  const beatSource = sources.find((source) => source.key === beatChoice) || sources.find((source) => source.clip.audio?.role === "music") || sources[0];
  const currentCuts = cutDraft?.project.id === project.id ? cutDraft : null, currentBeats = beatDraft?.project.id === project.id ? beatDraft : null;
  const staleCuts = Boolean(currentCuts && (currentCuts.project !== project || currentCuts.project.updatedAt !== project.updatedAt));
  const staleBeats = Boolean(currentBeats && (currentBeats.project !== project || currentBeats.project.updatedAt !== project.updatedAt));
  const captions = project.captions || [];

  function report(reason: unknown) {
    const code = reason instanceof AudioToolError || reason instanceof RippleEditError ? reason.code : "audio-unavailable";
    const text: Record<string, [string, string]> = {
      "source-too-large": ["منبع باید حداکثر ۶۴ مگابایت و ۱۵ دقیقه باشد؛ ابتدا فایل کوتاه‌تری وارد کن.", "The source must be at most 64 MiB and 15 minutes. Import a shorter source first."],
      "audio-unavailable": ["صدای این منبع قابل تحلیل نبود. فایل صوتی یا ویدیوی صدادار پشتیبانی‌شده انتخاب کن؛ پروژه حفظ شد.", "Could not analyze this source. Choose supported audio or a video with audio. The project is intact."],
      "invalid-settings": ["مقادیر تحلیل را بررسی کن. شبکهٔ دستی باید حداکثر ۲۰۰۰ نشانگر بسازد.", "Check the analysis settings. A manual grid can contain at most 2000 markers."],
      "invalid-ranges": ["بازه‌های حذف باید داخل تایم‌لاین و دارای طول مثبت باشند.", "Removal ranges must have a positive duration and stay inside the main timeline."],
      "tiny-remainder": ["این برش قطعه‌ای کوتاه‌تر از ۰٫۱ ثانیه باقی می‌گذارد. بازه یا انتخاب‌ها را تغییر بده؛ هیچ تغییری اعمال نشد.", "This cut would leave a piece shorter than 0.1 seconds. Adjust the ranges or selection. Nothing was changed."],
      "too-many-pieces": ["تعداد قطعات یا زیرنویس‌های حاصل بیش از سقف پروژه است؛ بازه‌های کمتری انتخاب کن.", "The result exceeds the clip, layer or subtitle limit. Select fewer ranges."],
      "invalid-project": ["این ترکیب برش قابل اعمال نیست؛ بازه‌های کمتری انتخاب کن. نسخهٔ فعلی حفظ شد.", "This combination of cuts could not be applied. Select fewer ranges. The current project is intact."],
    };
    setError((text[code] || text["audio-unavailable"])[fa ? 0 : 1]);
  }

  async function analyze(kind: "silence" | "beats") {
    const source = kind === "silence" ? silenceSource : beatSource;
    const asset = project.assets.find((item) => item.id === source?.clip.assetId);
    if (!source || !asset || busy || abort.current || !duration) return;
    const snapshot = project, operation = new AbortController(); abort.current = operation;
    setWorking(kind); setError(""); setMessage(""); onBusyChange(true);
    if (kind === "silence") setCutDraft(null); else setBeatDraft(null);
    try {
      const envelope = await analyzeToolAudio(asset, operation.signal);
      if (!mounted.current || latest.current.project.id !== snapshot.id || operation.signal.aborted) return;
      if (kind === "silence") {
        const proposals = sourceRangesToTimeline(source.clip, source.start, findSilences(envelope, { thresholdDb: Number(threshold), minimumDuration: Number(minimum), padding: Number(padding) })).map((range) => ({ start: Math.max(0, range.start), end: Math.min(duration, range.end) })).filter((range) => range.end - range.start >= .1 - 1e-6);
        const ranges = normalizeRemovalRanges(proposals, duration);
        if (ranges.length) setCutDraft({ project: snapshot, kind, ranges, selected: ranges.map((_, index) => index) });
        else setMessage(fa ? "سکوت قابل حذفی با این تنظیمات پیدا نشد؛ هیچ چیزی تغییر نکرد." : "No removable silence was found with these settings. Nothing changed.");
      } else {
        const times = sourceBeatsToTimeline(source.clip, source.start, detectBeatCandidates(envelope, Number(sensitivity)), duration);
        if (times.length) setBeatDraft({ project: snapshot, mode: "detected", times, selected: times.map((_, index) => index) });
        else setMessage(fa ? "ضرب مشخصی پیدا نشد. در صورت نیاز شبکهٔ BPM دستی بساز؛ این شبکه تشخیص خودکار نیست." : "No distinct beats were found. You can create a manual BPM grid; that grid is not automatic detection.");
      }
    } catch (reason) {
      if (mounted.current && latest.current.project.id === snapshot.id) {
        if (operation.signal.aborted) setMessage(fa ? "تحلیل لغو شد؛ پروژه تغییری نکرد." : "Analysis cancelled. The project is unchanged.");
        else report(reason);
      }
    } finally {
      if (abort.current === operation) abort.current = null;
      if (mounted.current) { setWorking(null); latest.current.onBusyChange(false); }
    }
  }

  function applyCuts() {
    if (busy || !currentCuts || staleCuts || !currentCuts.selected.length || latest.current.project !== currentCuts.project) return;
    try {
      const next = rippleDelete(project, currentCuts.ranges.filter((_, index) => currentCuts.selected.includes(index)));
      onChange(next); setCutDraft(null); setSelectedCues([]); setError("");
      setMessage(fa ? "برش‌های انتخابی یک‌جا اعمال شدند؛ واگرد کل این عملیات را برمی‌گرداند." : "Selected cuts applied together. Undo restores this entire operation.");
    } catch (reason) { report(reason); }
  }

  function reviewTranscript() {
    if (busy) return;
    try {
      const ranges = normalizeRemovalRanges(captions.filter((cue) => selectedCues.includes(cue.id)).map((cue) => ({ start: Math.max(0, cue.start), end: Math.min(duration, cue.end) })).filter((range) => range.end > range.start), duration);
      if (!ranges.length) { setError(fa ? "یک زیرنویس داخل تایم‌لاین انتخاب کن." : "Select a subtitle inside the timeline."); return; }
      setCutDraft({ project, kind: "transcript", ranges, selected: ranges.map((_, index) => index) }); setError(""); setMessage("");
    } catch (reason) { report(reason); }
  }

  function reviewFillers() {
    if (busy) return;
    try {
      const ranges = normalizeRemovalRanges(suggestFillerRanges(captions, duration), duration);
      if (!ranges.length) { setMessage(fa ? "پُرکنندهٔ صریح و زمان‌بندی‌شده‌ای پیدا نشد؛ هیچ چیزی تغییر نکرد." : "No clearly identified, timed filler words were found. Nothing changed."); return; }
      setCutDraft({ project, kind: "filler", ranges, selected: ranges.map((_, index) => index) }); setError(""); setMessage("");
    } catch (reason) { report(reason); }
  }

  function saveText(cue: SubtitleCue) {
    const text = (edits[cue.id] ?? cue.text).trim();
    if (busy || !text || text.length > 1000 || text === cue.text) return;
    onChange({ ...project, captions: captions.map((item) => item.id === cue.id ? { ...item, text, words: undefined } : item) });
    setEdits((value) => { const next = { ...value }; delete next[cue.id]; return next; });
    setMessage(cue.words?.length ? (fa ? "متن اصلاح شد؛ زمان‌بندی کلمه‌های این جمله پاک شد تا با متن قبلی اشتباه نشود. زمان ویدیو حفظ شد." : "Text corrected. This cue's word timing was cleared to avoid stale alignment. Video timing is unchanged.") : (fa ? "متن اصلاح شد؛ زمان ویدیو تغییری نکرد." : "Text corrected. Video timing is unchanged."));
  }

  function previewGrid() {
    if (busy || !bpm.trim() || !offset.trim()) return;
    try { const times = manualBeatGrid(duration, Number(bpm), Number(offset)); setBeatDraft({ project, mode: "manual", times, selected: times.map((_, index) => index) }); setError(""); setMessage(""); }
    catch (reason) { report(reason); }
  }

  function applyBeats(append: boolean) {
    if (busy || !currentBeats || staleBeats || !currentBeats.selected.length || latest.current.project !== currentBeats.project) return;
    const times = currentBeats.times.filter((_, index) => currentBeats.selected.includes(index));
    const markers = [...new Set([...(append ? project.beatMarkers || [] : []), ...times])].sort((a, b) => a - b);
    if (markers.length > MAX_BEAT_MARKERS) { setError(fa ? "حداکثر ۲۰۰۰ نشانگر پشتیبانی می‌شود؛ انتخاب را کمتر کن." : "At most 2000 markers are supported. Select fewer candidates."); return; }
    onChange({ ...project, beatMarkers: markers }); setBeatDraft(null); setError("");
    setMessage(fa ? "نشانگرها روی تایم‌لاین قرار گرفتند؛ خودکار برشی روی ویدیو ایجاد نمی‌کنند." : "Markers added to the timeline. They do not automatically cut your video.");
  }

  const sourceOptions = sources.map((source) => <option key={source.key} value={source.key}>{source.label}</option>);
  return <section className="analysis-tools" aria-label={fa ? "ابزارهای تحلیل و تدوین با متن" : "Audio analysis and transcript editing"}>
    <details className="advanced-tools analysis-silence"><summary>{fa ? "پیشنهاد حذف سکوت" : "Silence removal suggestions"}</summary><div className="advanced-content">
      <p>{fa ? "صدای منبع انتخابی روی همین دستگاه با آستانهٔ انرژی بررسی می‌شود؛ این ابزار تشخیص گفتار نیست و صدای لایه‌های دیگر را ترکیب نمی‌کند. فایل اصلی حفظ می‌شود. ابتدا پیشنهادها را بشنو و انتخاب کن؛ فقط «اعمال» زمان ویدیو، لایه‌ها و زیرنویس‌ها را کوتاه می‌کند." : "Analyze the selected source locally by audio energy. This is not speech recognition and does not mix other layers. Original files are preserved. Audition and select suggestions first; only Apply shortens video, layers and subtitles."}</p>
      <div className="advanced-row"><label>{fa ? "منبع بررسی سکوت" : "Silence analysis source"}<select aria-label={fa ? "منبع بررسی سکوت" : "Silence analysis source"} value={silenceSource?.key || ""} disabled={busy || !sources.length} onChange={(event) => { setSilenceChoice(event.target.value); setCutDraft(null); }}>{!sources.length && <option value="">{fa ? "ابتدا رسانه وارد کن" : "Import media first"}</option>}{sourceOptions}</select></label>
        <label>{fa ? "آستانهٔ سکوت (dBFS)" : "Silence threshold (dBFS)"}<input aria-label={fa ? "آستانهٔ سکوت" : "Silence threshold"} type="number" dir="ltr" min={-80} max={-10} step={1} value={threshold} disabled={busy} onChange={(event) => { setThreshold(event.target.value); setCutDraft(null); }}/></label>
        <label>{fa ? "حداقل سکوت (ثانیه)" : "Minimum silence (s)"}<input aria-label={fa ? "حداقل طول سکوت" : "Minimum silence duration"} type="number" dir="ltr" min={.1} max={10} step={.1} value={minimum} disabled={busy} onChange={(event) => { setMinimum(event.target.value); setCutDraft(null); }}/></label>
        <label>{fa ? "حفظ حاشیهٔ هر طرف (ثانیه)" : "Keep padding per side (s)"}<input aria-label={fa ? "حاشیهٔ حفظ سکوت" : "Silence padding"} type="number" dir="ltr" min={0} max={1} step={.05} value={padding} disabled={busy} onChange={(event) => { setPadding(event.target.value); setCutDraft(null); }}/></label>
        <button className="editor-button" disabled={busy || !silenceSource || !duration || !threshold.trim() || !minimum.trim() || !padding.trim()} onClick={() => void analyze("silence")}>{fa ? "یافتن پیشنهادهای سکوت" : "Find silence suggestions"}</button>
      </div>
    </div></details>

    <details className="advanced-tools analysis-transcript"><summary>{fa ? "تدوین با متن زیرنویس" : "Transcript-driven editing"}<span>{captions.length}</span></summary><div className="advanced-content">
      <p>{fa ? "این بخش زیرنویس‌های واقعی پروژه را نشان می‌دهد؛ ابتدا زیرنویس وارد کن یا از ابزار رونویسی بساز. اصلاح متن، تصویر را برش نمی‌دهد. برای حذف زمان گفتار، جمله‌ها را انتخاب و برش‌ها را بازبینی کن؛ سپس اعمال کن. پیشنهاد پُرکننده فقط روی واژهٔ زمان‌بندی‌شده یا جمله‌ای که تماماً از آواهای پُرکننده تشکیل شده کار می‌کند." : "This view uses the project's existing subtitles. Import captions or generate them with transcription first. Correcting text does not cut video. Review transcript cuts before applying. Filler suggestions only target time-aligned interjections or captions made entirely of filler sounds."}</p>
      <div className="analysis-transcript-list">{captions.map((cue, index) => <div className="analysis-transcript-cue" key={cue.id}>
        <label className="analysis-choice"><input type="checkbox" aria-label={`${fa ? "انتخاب جملهٔ متن" : "Select transcript cue"} ${index + 1}`} disabled={busy} checked={selectedCues.includes(cue.id)} onChange={(event) => setSelectedCues((value) => event.target.checked ? [...value, cue.id] : value.filter((id) => id !== cue.id))}/><span dir="ltr">{seconds(cue.start)} – {seconds(cue.end)}</span></label>
        <label className="analysis-cue-text"><span>{fa ? `متن جملهٔ ${index + 1}` : `Cue ${index + 1} text`}</span><textarea aria-label={`${fa ? "متن جملهٔ رونویسی" : "Transcript cue"} ${index + 1}${fa ? "" : " text"}`} rows={2} maxLength={1000} value={edits[cue.id] ?? cue.text} disabled={busy} dir="auto" onChange={(event) => setEdits((value) => ({ ...value, [cue.id]: event.target.value }))}/></label>
        <div className="analysis-actions"><button className="editor-button" disabled={busy || cue.start >= duration} aria-label={`${fa ? "رفتن به جملهٔ متن" : "Seek transcript cue"} ${index + 1}`} onClick={() => onSeek(cue.start)}>{fa ? "رفتن" : "Seek"}</button><button className="editor-button" disabled={busy || cue.start >= duration} aria-label={`${fa ? "شنیدن جملهٔ متن" : "Audition transcript cue"} ${index + 1}`} onClick={() => onPreviewRange(cue.start, Math.min(duration, cue.end))}>{fa ? "شنیدن" : "Audition"}</button><button className="editor-button" disabled={busy || !(edits[cue.id] ?? "").trim() || edits[cue.id]?.trim() === cue.text} aria-label={`${fa ? "ذخیرهٔ اصلاح متن جمله" : "Save transcript text"} ${index + 1}`} onClick={() => saveText(cue)}>{fa ? "ذخیرهٔ متن" : "Save text"}</button></div>
      </div>)}</div>
      {!captions.length && <p>{fa ? "هنوز زیرنویسی در پروژه نیست؛ متنی ساخته یا حدس زده نمی‌شود." : "There are no subtitles in this project yet. No transcript is invented."}</p>}
      <div className="advanced-row"><button className="editor-button" disabled={busy || !captions.length} onClick={() => setSelectedCues(captions.map((cue) => cue.id))}>{fa ? "انتخاب همهٔ جمله‌ها" : "Select all transcript cues"}</button><button className="editor-button" disabled={busy || !selectedCues.length} onClick={() => setSelectedCues([])}>{fa ? "لغو انتخاب جمله‌ها" : "Clear transcript selection"}</button><button className="editor-button" disabled={busy || !selectedCues.length || !duration} onClick={reviewTranscript}>{fa ? "بازبینی حذف زمان جمله‌های انتخابی" : "Review selected transcript cuts"}</button><button className="editor-button" disabled={busy || !captions.length || !duration} onClick={reviewFillers}>{fa ? "پیشنهاد برش آواهای پُرکننده" : "Suggest filler-word cuts"}</button></div>
    </div></details>

    {currentCuts && <div className="advanced-tools analysis-cut-draft"><div className="advanced-content"><h3>{currentCuts.kind === "silence" ? (fa ? "بازبینی سکوت‌های پیشنهادی" : "Review silence suggestions") : currentCuts.kind === "filler" ? (fa ? "بازبینی آواهای پُرکننده" : "Review filler-word suggestions") : (fa ? "بازبینی برش‌های متن" : "Review transcript cuts")}</h3><p>{fa ? "بازه‌های انتخابی از کل تایم‌لاین حذف و لایه‌ها، زیرنویس‌ها و نشانگرها هم‌زمان جابه‌جا می‌شوند. پیش از اعمال، هر بازه را بشنو و تیک موارد ناخواسته را بردار. ترنزیشن‌های مجاور برش به کات ساده در میانهٔ انتقال تبدیل می‌شوند؛ اصل رسانه‌ها محفوظ می‌ماند." : "Selected ranges are removed from the whole timeline. Audition each range and uncheck unwanted cuts before applying. Layers, captions and markers ripple together. Adjoining transitions become hard cuts at their original midpoints. Source media is preserved."}</p>
      {staleCuts && <p role="alert">{fa ? "پروژه پس از این پیشنهاد تغییر کرده؛ دوباره تحلیل یا بازبینی کن." : "The project changed after this draft. Analyze or review again."}</p>}
      <ul className="analysis-range-list">{currentCuts.ranges.map((range, index) => <li key={`${range.start}-${range.end}`}><label className="analysis-choice"><input type="checkbox" aria-label={`${fa ? "انتخاب بازهٔ حذف" : "Select removal range"} ${index + 1}`} checked={currentCuts.selected.includes(index)} disabled={busy || staleCuts} onChange={(event) => setCutDraft((value) => value ? { ...value, selected: event.target.checked ? [...value.selected, index] : value.selected.filter((item) => item !== index) } : null)}/><span dir="ltr">{seconds(range.start)} – {seconds(range.end)}</span></label><button className="editor-button" disabled={busy || staleCuts} aria-label={`${fa ? "شنیدن بازهٔ حذف" : "Audition removal range"} ${index + 1}`} onClick={() => onPreviewRange(range.start, range.end)}>{fa ? "شنیدن بازه" : "Audition range"}</button></li>)}</ul>
      <div className="advanced-row"><button className="editor-button editor-primary" disabled={busy || staleCuts || !currentCuts.selected.length} onClick={applyCuts}>{currentCuts.kind === "silence" ? (fa ? "اعمال حذف سکوت‌های انتخابی" : "Apply selected silence removals") : currentCuts.kind === "filler" ? (fa ? "اعمال برش‌های پُرکنندهٔ انتخابی" : "Apply selected filler cuts") : (fa ? "اعمال برش‌های متن" : "Apply transcript cuts")}</button><button className="editor-button" disabled={working !== null} onClick={() => setCutDraft(null)}>{fa ? "کنارگذاشتن پیشنهاد برش" : "Discard cut draft"}</button><span className="analysis-summary" dir="ltr">{seconds(currentCuts.ranges.reduce((sum, range, index) => sum + (currentCuts.selected.includes(index) ? range.end - range.start : 0), 0))}</span></div>
    </div></div>}

    <details className="advanced-tools analysis-beats"><summary>{fa ? "نشانگرهای ضرب موسیقی" : "Music beat markers"}<span>{project.beatMarkers?.length || 0} / {MAX_BEAT_MARKERS}</span></summary><div className="advanced-content">
      <p>{fa ? "افزایش انرژی صدای منبع، ضرب‌های احتمالی را پیشنهاد می‌دهد؛ این تخمین موسیقایی قطعی نیست. نشانگرها را بشنو و انتخاب کن. فایل حداکثر ۶۴ مگابایت و ۱۵ دقیقه؛ هیچ صدایی بارگذاری نمی‌شود." : "Local positive energy flux proposes possible beats. This is an onset estimate, not guaranteed musical timing. Audition and select markers. Sources are limited to 64 MiB and 15 minutes; audio is never uploaded."}</p>
      <div className="advanced-row"><label>{fa ? "منبع بررسی ضرب" : "Beat analysis source"}<select aria-label={fa ? "منبع بررسی ضرب" : "Beat analysis source"} value={beatSource?.key || ""} disabled={busy || !sources.length} onChange={(event) => { setBeatChoice(event.target.value); setBeatDraft(null); }}>{!sources.length && <option value="">{fa ? "ابتدا رسانه وارد کن" : "Import media first"}</option>}{sourceOptions}</select></label><label>{fa ? "سخت‌گیری تشخیص ضرب" : "Beat detection selectivity"}<input type="number" aria-label={fa ? "سخت‌گیری تشخیص ضرب" : "Beat detection selectivity"} dir="ltr" min={1} max={4} step={.1} value={sensitivity} disabled={busy} onChange={(event) => { setSensitivity(event.target.value); setBeatDraft(null); }}/></label><button className="editor-button" disabled={busy || !beatSource || !duration || !sensitivity.trim()} onClick={() => void analyze("beats")}>{fa ? "تحلیل ضرب‌های صدا" : "Analyze audio beats"}</button></div>
      <fieldset className="analysis-manual-grid" disabled={busy}><legend>{fa ? "شبکهٔ BPM دستی؛ تشخیص خودکار نیست" : "Manual BPM grid — not detected"}</legend><div className="advanced-row"><label>BPM<input aria-label={fa ? "BPM دستی" : "Manual BPM"} type="number" dir="ltr" min={30} max={300} step={1} value={bpm} onChange={(event) => setBpm(event.target.value)}/></label><label>{fa ? "شروع شبکه روی تایم‌لاین (ثانیه)" : "Timeline grid offset (s)"}<input aria-label={fa ? "شروع شبکهٔ دستی" : "Manual grid offset"} type="number" dir="ltr" min={0} max={duration} step={.01} value={offset} onChange={(event) => setOffset(event.target.value)}/></label><button className="editor-button" disabled={!duration || !bpm.trim() || !offset.trim()} onClick={previewGrid}>{fa ? "پیش‌نمایش شبکهٔ ضرب دستی" : "Preview manual beat grid"}</button></div></fieldset>
      {currentBeats && <div className="analysis-beat-draft"><h3>{currentBeats.mode === "manual" ? (fa ? "پیشنهاد شبکهٔ دستی" : "Manual grid draft") : (fa ? "ضرب‌های استخراج‌شده از صدا" : "Detected onset candidates")}</h3>{staleBeats && <p role="alert">{fa ? "پروژه تغییر کرده؛ نشانگرها را دوباره بساز." : "The project changed. Regenerate markers."}</p>}<ul className="analysis-beat-list">{currentBeats.times.map((time, index) => <li key={`${time}-${index}`}><label className="analysis-choice"><input type="checkbox" aria-label={`${fa ? "انتخاب نشانگر ضرب" : "Select beat marker"} ${index + 1}`} checked={currentBeats.selected.includes(index)} disabled={busy || staleBeats} onChange={(event) => setBeatDraft((value) => value ? { ...value, selected: event.target.checked ? [...value.selected, index] : value.selected.filter((item) => item !== index) } : null)}/><span dir="ltr">{seconds(time)}</span></label><button className="editor-button" disabled={busy || staleBeats} aria-label={`${fa ? "شنیدن ضرب" : "Audition beat"} ${index + 1}`} onClick={() => onPreviewRange(Math.max(0, time - .12), Math.min(duration, time + .35))}>{fa ? "شنیدن" : "Audition"}</button></li>)}</ul><div className="advanced-row"><button className="editor-button" disabled={busy || staleBeats || !currentBeats.selected.length} onClick={() => applyBeats(false)}>{fa ? "جایگزینی نشانگرهای ضرب" : "Replace beat markers"}</button><button className="editor-button" disabled={busy || staleBeats || !currentBeats.selected.length} onClick={() => applyBeats(true)}>{fa ? "افزودن نشانگرهای انتخابی" : "Append selected beat markers"}</button><button className="editor-button" disabled={working !== null} onClick={() => setBeatDraft(null)}>{fa ? "کنارگذاشتن پیشنهاد ضرب" : "Discard beat draft"}</button></div></div>}
      <button className="editor-button" disabled={busy || !project.beatMarkers?.length} onClick={() => onChange({ ...project, beatMarkers: [] })}>{fa ? "حذف همهٔ نشانگرهای ضرب" : "Clear all beat markers"}</button>
    </div></details>
    <div className="analysis-feedback" aria-live="polite">{working && <div className="advanced-row" role="status"><span>{fa ? "در حال تحلیل محلی صدای اصلی…" : "Analyzing original audio locally…"}</span><button className="editor-button" onClick={() => abort.current?.abort()}>{fa ? "لغو تحلیل صدا" : "Cancel audio analysis"}</button></div>}{error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}</div>
  </section>;
}
