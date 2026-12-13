"use client";

import { useEffect, useRef, useState } from "react";
import { clipDuration, clipStartTime, clipTimeAtSource, sourceAtClipTime, type EditorProject, type SubtitleCue } from "@/lib/editor/model";
import { extractTranscriptionAudio, MAX_TRANSCRIPTION_SECONDS, transcriptToCues, TranscriptionError, validTranscriptionRange, type TranscriptionLanguage } from "@/lib/editor/transcription";
import { transcribeAudio, type TranscriptionProgress } from "@/lib/editor/transcription-client";
import "./automatic-subtitles.css";

type Props = { project: EditorProject; fa: boolean; disabled: boolean; onBusyChange: (busy: boolean) => void; onChange: (project: EditorProject) => void };
type Draft = { projectId: string; revision: number; cues: SubtitleCue[] };

export function AutomaticSubtitles({ project, fa, disabled, onBusyChange, onChange }: Props) {
  const [choice, setChoice] = useState("");
  const [range, setRange] = useState({ key: "", from: "0", to: "120" });
  const [language, setLanguage] = useState<TranscriptionLanguage>("fa");
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState<TranscriptionProgress | { stage: "extracting" }>({ stage: "extracting" });
  const [elapsed, setElapsed] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const abort = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const latest = useRef({ project, onBusyChange, onChange });
  useEffect(() => { latest.current = { project, onBusyChange, onChange }; }, [project, onBusyChange, onChange]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; abort.current?.abort(); latest.current.onBusyChange(false); }; }, []);
  useEffect(() => { if (!working) return; const timer = setInterval(() => setElapsed((value) => value + 1), 1000); return () => clearInterval(timer); }, [working]);

  const sources = [
    ...project.clips.map((clip, index) => ({ key: `main:${clip.id}`, clip, start: clipStartTime(project.clips, index), label: `${fa ? "کلیپ" : "Clip"} ${index + 1}: ${clip.name}` })),
    ...(project.overlays || []).map((clip, index) => ({ key: `layer:${clip.id}`, clip, start: clip.start, label: `${fa ? "لایه" : "Layer"} ${index + 1}: ${clip.name}` })),
  ];
  const source = sources.find((item) => item.key === choice) || sources[0];
  const asset = project.assets.find((item) => item.id === source?.clip.assetId);
  const fromText = range.key === source?.key ? range.from : "0";
  const toText = range.key === source?.key ? range.to : String(Math.min(MAX_TRANSCRIPTION_SECONDS, source ? clipDuration(source.clip) : 0));
  const from = Number(fromText), to = Number(toText);
  const sourceFrom = source ? sourceAtClipTime(source.clip, from) : 0, sourceTo = source ? sourceAtClipTime(source.clip, to) : 0;
  const valid = Boolean(source && !source.clip.playback?.freeze && fromText.trim() && toText.trim() && validTranscriptionRange(from, to, clipDuration(source.clip)) && sourceTo - sourceFrom > 0 && sourceTo - sourceFrom <= MAX_TRANSCRIPTION_SECONDS);
  const busy = disabled || working;
  const currentDraft = draft?.projectId === project.id ? draft : null;
  const stale = currentDraft !== null && currentDraft.revision !== project.updatedAt;

  function errorMessage(reason: unknown) {
    const code = reason instanceof TranscriptionError ? reason.code : "model-unavailable";
    const messages: Record<string, [string, string]> = {
      "invalid-range": ["یک بازهٔ معتبر تا ۱۲۰ ثانیه از کلیپ انتخاب کن.", "Choose a valid clip range of at most 120 seconds."],
      "source-too-large": ["برای محدودکردن حافظه، فایل منبع باید حداکثر ۹۶ مگابایت و ۲۰ دقیقه باشد؛ ابتدا یک فایل کوتاه‌تر وارد کن.", "For bounded memory, the source must be at most 96 MiB and 20 minutes. Import a shorter file first."],
      "audio-unavailable": ["صدای فایل قابل خواندن نبود. یک فایل صوتی یا ویدیوی صدادار پشتیبانی‌شده انتخاب کن.", "Could not decode the audio. Choose a supported audio file or video with audio."],
      "silent-audio": ["در این بازه صدای کافی پیدا نشد؛ هیچ زیرنویسی ساخته نشد.", "This range contains no detectable audio energy. No subtitles were generated."],
      "invalid-result": ["مدل نتیجهٔ زمان‌بندی‌شدهٔ معتبر برنگرداند؛ زیرنویس‌های قبلی حفظ شدند.", "The model returned no valid timestamped result. Existing subtitles are intact."],
      "model-unavailable": ["بارگیری یا اجرای مدل ممکن نشد. اتصال به Hugging Face، فضای مرورگر و پشتیبانی WebAssembly را بررسی و دوباره تلاش کن.", "The model could not load or run. Check access to Hugging Face, browser storage and WebAssembly support, then retry."],
      "worker-unavailable": ["مرورگر اجرای پردازش محلی را پشتیبانی نمی‌کند؛ Chrome یا Edge دسکتاپ را امتحان کن.", "This browser cannot start local processing. Try desktop Chrome or Edge."],
      "timed-out": ["پردازش بیش از حد طول کشید؛ یک بازهٔ کوتاه‌تر انتخاب کن.", "Processing timed out. Choose a shorter range."],
    };
    return messages[code][fa ? 0 : 1];
  }

  async function generate() {
    if (!source || !asset || !valid || busy || abort.current) return;
    const snapshot = project;
    const operation = new AbortController(); abort.current = operation;
    setWorking(true); setElapsed(0); setError(""); setMessage(""); setDraft(null); setProgress({ stage: "extracting" }); onBusyChange(true);
    try {
      const samples = await extractTranscriptionAudio(asset, sourceFrom, sourceTo, operation.signal);
      const chunks = await transcribeAudio(samples, language, { signal: operation.signal, onProgress: (value) => { if (mounted.current && !operation.signal.aborted) setProgress(value); } });
      const cues = transcriptToCues(chunks, 0, sourceTo - sourceFrom).map((cue) => ({ ...cue, start: source.start + clipTimeAtSource(source.clip, sourceFrom + cue.start), end: source.start + clipTimeAtSource(source.clip, sourceFrom + cue.end) }));
      if (!cues.length) throw new TranscriptionError("invalid-result");
      if (mounted.current && latest.current.project.id === snapshot.id && !operation.signal.aborted) {
        setDraft({ projectId: snapshot.id, revision: snapshot.updatedAt, cues });
        setMessage(fa ? "نتیجه آماده است. متن را بازبینی کن و سپس به زیرنویس‌ها اضافه کن؛ خطاهای مدل کوچک طبیعی است." : "The draft is ready. Review it before applying; a small model can make recognition errors.");
      }
    } catch (reason) {
      if (mounted.current) {
        if (operation.signal.aborted) setMessage(fa ? "پردازش لغو شد؛ زیرنویس‌های قبلی حفظ شدند." : "Transcription cancelled. Existing subtitles are intact.");
        else setError(errorMessage(reason));
      }
    } finally {
      if (abort.current === operation) abort.current = null;
      if (mounted.current) { setWorking(false); latest.current.onBusyChange(false); }
    }
  }

  function apply(replace: boolean) {
    if (!currentDraft || stale || busy) return;
    const current = latest.current.project;
    if (current.id !== currentDraft.projectId || current.updatedAt !== currentDraft.revision) return;
    const captions = replace ? currentDraft.cues : [...(current.captions || []), ...currentDraft.cues];
    if (captions.length > 2000) { setError(fa ? "حداکثر ۲۰۰۰ زیرنویس پشتیبانی می‌شود؛ تعدادی را حذف کن یا جایگزینی را انتخاب کن." : "The limit is 2000 subtitles. Remove some or choose Replace."); return; }
    if (replace && current.captions?.length && !window.confirm(fa ? "زیرنویس‌های فعلی با نتیجهٔ بازبینی‌شده جایگزین شوند؟" : "Replace existing subtitles with this reviewed draft?")) return;
    latest.current.onChange({ ...current, captions: captions.sort((a, b) => a.start - b.start || a.end - b.end) });
    setDraft(null); setMessage(fa ? "نتیجه اعمال شد؛ متن و زمان را در بخش زیرنویس‌ها می‌توانی ویرایش کنی." : "Draft applied. Edit its text and timing in Subtitles & SRT.");
  }

  return <details className="editor-auto-subtitles" open>
    <summary>{fa ? "زیرنویس خودکار محلی" : "Automatic local subtitles"}</summary>
    <div className="editor-auto-content"><p>{fa ? "Whisper Tiny چندزبانه روی همین دستگاه اجرا می‌شود؛ صدای تو بارگذاری نمی‌شود. فقط پس از انتخاب «ساخت زیرنویس» مدل و موتور پردازش (تقریباً ۵۰ تا ۱۰۰ مگابایت) دریافت می‌شوند و مرورگر در صورت امکان آن‌ها را نگه می‌دارد. نخستین بار اینترنت لازم است." : "Multilingual Whisper Tiny runs on this device; your audio is not uploaded. Only Generate subtitles downloads the model and runtime (roughly 50–100 MB). The browser may cache them. The first run needs internet."}</p>
      <div className="editor-auto-settings"><label>{fa ? "منبع صدا" : "Audio source"}<select aria-label={fa ? "منبع زیرنویس خودکار" : "Automatic subtitle source"} value={source?.key || ""} disabled={busy || !sources.length} onChange={(event) => { setChoice(event.target.value); setDraft(null); }}><option value="" disabled>{fa ? "یک کلیپ یا لایه انتخاب کن" : "Choose a clip or layer"}</option>{sources.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
        <label>{fa ? "زبان گفتار" : "Spoken language"}<select aria-label={fa ? "زبان گفتار" : "Spoken language"} value={language} disabled={busy} onChange={(event) => setLanguage(event.target.value as TranscriptionLanguage)}><option value="fa">فارسی / Persian</option><option value="en">English</option></select></label>
        <label>{fa ? "از ابتدای کلیپ (ثانیه)" : "From clip start (s)"}<input aria-label={fa ? "شروع بازهٔ رونویسی" : "Transcription range start"} type="number" dir="ltr" min={0} step={.01} value={fromText} disabled={busy || !source} onChange={(event) => setRange({ key: source.key, from: event.target.value, to: toText })}/></label>
        <label>{fa ? "تا ابتدای کلیپ (ثانیه)" : "To clip time (s)"}<input aria-label={fa ? "پایان بازهٔ رونویسی" : "Transcription range end"} type="number" dir="ltr" min={0} step={.01} max={source ? clipDuration(source.clip) : 0} value={toText} disabled={busy || !source} onChange={(event) => setRange({ key: source.key, from: fromText, to: event.target.value })}/></label>
      </div><p>{fa ? "هر نوبت حداکثر ۱۲۰ ثانیه از یک کلیپ یا لایه پردازش می‌شود و زمان‌ها روی تایم‌لاین همان پروژه قرار می‌گیرند. این کار روی فایل اصلی انجام می‌شود، نه نسخهٔ سبک." : "Each request processes up to 120 seconds of one clip or layer and maps its timestamps onto this project's timeline. It uses the original source, not preview proxies."}</p>
      <div className="editor-auto-actions"><button className="editor-button editor-primary" disabled={busy || !valid || !asset} onClick={() => void generate()}>{fa ? "ساخت زیرنویس محلی" : "Generate local subtitles"}</button>{working && <button className="editor-button" onClick={() => abort.current?.abort()}>{fa ? "لغو رونویسی" : "Cancel transcription"}</button>}</div>
      {working && <div className="editor-auto-progress" role="status"><span>{progress.stage === "extracting" ? (fa ? "در حال خواندن صدای اصلی…" : "Reading original audio…") : progress.stage === "loading" ? (fa ? "در حال دریافت مدل و آماده‌سازی…" : "Loading model and runtime…") : (fa ? "در حال تشخیص گفتار روی این دستگاه…" : "Recognizing speech on this device…")}</span><progress max={1} value={progress.stage === "loading" ? progress.progress : undefined} aria-label={fa ? "پیشرفت رونویسی" : "Transcription progress"}/><span dir="ltr">{elapsed}s</span></div>}
      {error && <p className="editor-auto-error" role="alert">{error}</p>}{message && <p role="status">{message}</p>}
      {currentDraft && <div className="editor-auto-draft"><h3>{fa ? "پیش‌نویس؛ پیش از اعمال بازبینی کن" : "Draft — review before applying"}</h3>{stale && <p className="editor-auto-error" role="alert">{fa ? "پروژه پس از رونویسی تغییر کرده؛ برای حفظ زمان‌بندی دوباره پردازش کن." : "The project changed after transcription. Regenerate to preserve timing."}</p>}<ol>{currentDraft.cues.map((cue) => <li key={cue.id}><time dir="ltr">{cue.start.toFixed(2)} – {cue.end.toFixed(2)} s</time><span dir="auto">{cue.text}</span></li>)}</ol><div className="editor-auto-actions"><button className="editor-button" disabled={busy || stale} onClick={() => apply(false)}>{fa ? "افزودن نتیجه به زیرنویس‌ها" : "Append draft subtitles"}</button><button className="editor-button" disabled={busy || stale} onClick={() => apply(true)}>{fa ? "جایگزینی زیرنویس‌ها با نتیجه" : "Replace subtitles with draft"}</button><button className="editor-button" disabled={working} onClick={() => setDraft(null)}>{fa ? "کنارگذاشتن نتیجه" : "Discard draft"}</button></div></div>}
    </div>
  </details>;
}
