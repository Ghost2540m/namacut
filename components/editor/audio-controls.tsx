"use client";

import type { TimelineClip } from "@/lib/editor/model";
import { resolveClipAudio } from "@/lib/editor/audio";
import "./audio-controls.css";

export function AudioControls({ clip, fa, disabled, onChange }: {
  clip: TimelineClip;
  fa: boolean;
  disabled: boolean;
  onChange: (patch: Partial<TimelineClip>) => void;
}) {
  const audio = resolveClipAudio(clip);
  const id = `audio-${clip.id}`;
  function patch(values: Partial<NonNullable<TimelineClip["audio"]>>) {
    onChange({ audio: { ...clip.audio, ...values } });
  }
  return <section className="editor-audio-controls" aria-labelledby={`${id}-heading`}>
    <div className="editor-audio-heading"><h3 id={`${id}-heading`}>{fa ? "پردازش صدا" : "Audio shaping"}</h3><button className="editor-button" type="button" disabled={disabled} onClick={() => onChange({ audio: undefined })}>{fa ? "بازنشانی صدا" : "Reset audio"}</button></div>
    <label htmlFor={`${id}-role`}>{fa ? "نقش صدا" : "Audio role"}<select id={`${id}-role`} aria-label={`${fa ? "نقش صدا" : "Audio role"}: ${clip.name}`} disabled={disabled} value={audio.role} onChange={(event) => patch({ role: event.target.value === "original" ? undefined : event.target.value as "music" | "voice" })}><option value="original">{fa ? "صدای اصلی" : "Original audio"}</option><option value="music">{fa ? "موسیقی پس‌زمینه" : "Background music"}</option><option value="voice">{fa ? "گفتار / گوینده" : "Voice / dialogue"}</option></select></label>
    <div className="editor-audio-fades">{([
      ["fadeIn", fa ? "محو ورود صدا (ثانیه)" : "Audio fade in (seconds)"],
      ["fadeOut", fa ? "محو خروج صدا (ثانیه)" : "Audio fade out (seconds)"],
    ] as const).map(([field, label]) => <label key={field} htmlFor={`${id}-${field}`}>{label}<input id={`${id}-${field}`} aria-label={`${label}: ${clip.name}`} type="number" dir="ltr" min={0} max={10} step={0.1} value={audio[field]} disabled={disabled} onChange={(event) => { const value = event.currentTarget.valueAsNumber; if (Number.isFinite(value) && value >= 0 && value <= 10) patch({ [field]: value }); }}/></label>)}</div>
    <label className="editor-audio-ducking" htmlFor={`${id}-ducking`}><input id={`${id}-ducking`} type="checkbox" disabled={disabled || audio.role !== "music"} checked={audio.ducking} onChange={(event) => patch({ ducking: event.target.checked })}/><span>{fa ? "کاهش خودکار موسیقی هنگام گفتار" : "Automatically lower music during voice"}</span></label>
    <p>{fa ? "برای کاهش خودکار، موسیقی و کلیپ گوینده را با نقش مناسب مشخص کن. سطح موسیقی هنگام صدای گوینده به ۲۲٪ می‌رسد؛ سکوت از انرژی صدا تشخیص داده می‌شود، نه متن گفتار. برای فایل‌های بیش از ۶۴ مگابایت یا ۱۵ دقیقه و قالب‌های تحلیل‌ناپذیر، کل بازهٔ گوینده ملاک است." : "Mark music and voice clips with their roles. Music drops to 22% during voice activity, using audio energy rather than speech recognition. For files over 64 MB / 15 minutes or unsupported analysis formats, the whole marked voice interval is used."}</p>
    <p>{fa ? "محو صدا از طول کلیپ بیشتر نمی‌شود و در پیش‌نمایش و خروجی اعمال می‌شود." : "Audio fades are limited to the clip length and apply to preview and export."}</p>
  </section>;
}
