"use client";

import { useState } from "react";
import { clipDuration, clipStartTime, formatTime, type EditorProject, type TimelineClip } from "@/lib/editor/model";
import { changeClipPlayback, insertFreezeFrame, playbackSelectionTime } from "@/lib/editor/playback";

type Props = { project: EditorProject; clip?: TimelineClip; fa: boolean; disabled: boolean; playhead: number; onSeek: (time: number) => void; onChange: (project: EditorProject, time?: number, selectedId?: string) => void };

export function SpeedControls({ project, clip, fa, disabled, playhead, onSeek, onChange }: Props) {
  const [rate, setRate] = useState("1"), [from, setFrom] = useState("0.5"), [to, setTo] = useState("2"), [hold, setHold] = useState("2");
  const [error, setError] = useState("");
  const frozen = Boolean(clip?.playback?.freeze);
  const usableRate = (value: string) => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= .25 && Number(value) <= 4;
  const start = clip ? clipStartTime(project.clips, project.clips.indexOf(clip)) : 0;
  const elapsed = clip ? playbackSelectionTime(project, clip.id, playhead) : 0;
  function apply(kind: "normal" | "constant" | "ramp") {
    if (!clip || disabled) return;
    try { const next = changeClipPlayback(project, clip.id, kind === "normal" ? undefined : kind === "constant" ? { rate: Number(rate) } : { ramp: { from: Number(from), to: Number(to) } }); onChange(next, clipStartTime(next.clips, project.clips.indexOf(clip)), clip.id); setError(""); }
    catch { setError(fa ? "این سرعت، کلیپ را بیش از حد کوتاه می‌کند یا تنظیم نامعتبر است." : "That speed makes this clip too short, or the settings are invalid."); }
  }
  return <details className="advanced-tools editor-speed-controls" open><summary>{fa ? "سرعت، رمپ و فریم ثابت" : "Speed, ramp & freeze frame"}</summary><div className="advanced-content">
    <p>{fa ? "سرعت ثابت یا تغییر تدریجی سرعت را روی کلیپ انتخاب‌شده اعمال کن. زمان زیرنویس‌ها، نشانگرها و شروع لایه‌ها همراه تغییر جابه‌جا می‌شود؛ سرعت خود لایه‌های موسیقی مستقل می‌ماند. فریم ثابت بی‌صداست و از فایل اصلی استفاده می‌کند." : "Apply constant or gradually changing speed to the selected clip. Captions, markers and layer starts follow the edit; music layers keep their own speed. Freeze frames are silent and share the original media."}</p>
    {clip ? <><p>{clip.name} · {fa ? "مدت خروجی" : "Output duration"}: <b dir="ltr">{formatTime(clipDuration(clip))}</b> · <span dir="ltr">{frozen ? `Freeze ${clip.playback!.freeze!.duration.toFixed(2)} s` : clip.playback?.ramp ? `${clip.playback.ramp.from}× → ${clip.playback.ramp.to}×` : `${clip.playback?.rate || 1}×`}</span></p>
      <div className="advanced-row"><label>{fa ? "ضریب سرعت" : "Playback speed"}<input type="number" min={.25} max={4} step={.25} dir="ltr" value={rate} disabled={disabled || frozen} onChange={(event) => setRate(event.target.value)}/></label><button className="editor-button" disabled={disabled || frozen || !usableRate(rate)} onClick={() => apply("constant")}>{fa ? "اعمال سرعت" : "Apply speed"}</button><button className="editor-button" disabled={disabled || frozen || !clip.playback} onClick={() => apply("normal")}>{fa ? "سرعت عادی" : "Reset speed"}</button></div>
      <div className="advanced-row"><label>{fa ? "سرعت آغاز رمپ" : "Ramp start speed"}<input type="number" min={.25} max={4} step={.25} dir="ltr" value={from} disabled={disabled || frozen} onChange={(event) => setFrom(event.target.value)}/></label><label>{fa ? "سرعت پایان رمپ" : "Ramp end speed"}<input type="number" min={.25} max={4} step={.25} dir="ltr" value={to} disabled={disabled || frozen} onChange={(event) => setTo(event.target.value)}/></label><button className="editor-button" disabled={disabled || frozen || !usableRate(from) || !usableRate(to)} onClick={() => apply("ramp")}>{fa ? "اعمال رمپ سرعت" : "Apply speed ramp"}</button></div>
      <div className="advanced-row"><label>{fa ? "مدت فریم ثابت (ثانیه)" : "Freeze duration (seconds)"}<input type="number" min={.1} max={30} step={.1} dir="ltr" value={hold} disabled={disabled || frozen} onChange={(event) => setHold(event.target.value)}/></label><button className="editor-button" disabled={disabled || frozen || !hold.trim() || !(Number(hold) >= .1 && Number(hold) <= 30)} onClick={() => { try { const result = insertFreezeFrame(project, clip.id, elapsed, Number(hold)); onChange(result.project, result.time, result.clipId); setError(""); } catch { setError(fa ? "ساخت فریم ثابت ممکن نشد؛ جای نشانگر و مدت را بررسی کن." : "Could not insert a freeze frame. Check position and duration."); } }}>{fa ? "درج فریم ثابت در موقعیت کلیپ" : "Insert freeze frame at clip position"}</button><button className="editor-button" disabled={disabled} onClick={() => onSeek(start + elapsed)}>{fa ? "نمایش موقعیت فریم" : "Preview frame position"}</button><span dir="ltr">{formatTime(elapsed)} / {formatTime(clipDuration(clip))}</span></div>
      <p>{fa ? "سرعت از ۰٫۲۵ تا ۴ برابر و هر فریم ثابت از ۰٫۱ تا ۳۰ ثانیه است. در رمپ، سرعت از مقدار آغاز تا پایان در طول منبع تغییر می‌کند. روانی حرکت آهسته به فریم‌های فایل اصلی بستگی دارد." : "Speed ranges from 0.25× to 4×; a freeze lasts 0.1–30 seconds. Ramp speed changes from start to end across the source. Slow-motion smoothness depends on the source frames."}</p></> : <p>{fa ? "یک کلیپ اصلی انتخاب کن." : "Select a main video clip."}</p>}
    {error && <p role="alert">{error}</p>}
  </div></details>;
}
