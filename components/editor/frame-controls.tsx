"use client";

import type { EditorProject, TimelineClip } from "@/lib/editor/model";
import type { PublishPreset } from "@/lib/editor/publish-presets";
import { PublishWorkflow } from "./publish-workflow";
import "./studio-tools.css";

export function FrameControls({ project, clip, fa, disabled, guides, onGuides, onChange, onClipChange, onPublishApply }: { project: EditorProject; clip?: TimelineClip; fa: boolean; disabled: boolean; guides: boolean; onGuides: (value: boolean) => void; onChange: (project: EditorProject) => void; onClipChange: (patch: Partial<TimelineClip>) => void; onPublishApply?: (preset: PublishPreset) => void }) {
  return <section className="studio-frame-controls" aria-labelledby="frame-heading"><h3 id="frame-heading">{fa ? "قاب و ترکیب‌بندی" : "Frame & composition"}</h3>
    <PublishWorkflow project={project} fa={fa} disabled={disabled} onApply={(next, preset) => { onChange(next); onGuides(true); onPublishApply?.(preset); }}/>
    <label>{fa ? "نسبت خروجی" : "Output aspect ratio"}<select aria-label={fa ? "نسبت خروجی" : "Output aspect ratio"} disabled={disabled} value={project.frame?.aspect || "source"} onChange={(event) => onChange({ ...project, frame: { ...project.frame, aspect: event.target.value as "source" | "16:9" | "9:16" | "1:1" } })}><option value="source">{fa ? "همان ویدیوی اول" : "First source"}</option><option value="16:9">16:9 · YouTube</option><option value="9:16">9:16 · Reels / Stories</option><option value="1:1">1:1 · Square</option></select></label>
    <label>{fa ? "قرارگیری تصویر" : "Picture fit"}<select aria-label={fa ? "قرارگیری تصویر" : "Picture fit"} disabled={disabled} value={project.frame?.fit || "contain"} onChange={(event) => onChange({ ...project, frame: { ...project.frame, fit: event.target.value as "contain" | "cover" } })}><option value="contain">{fa ? "نمایش کامل با حاشیه" : "Fit entire picture"}</option><option value="cover">{fa ? "پرکردن قاب با برش" : "Fill frame / crop"}</option></select></label>
    {clip && <>{([ ["x", fa ? "جابه‌جایی افقی کلیپ" : "Clip horizontal framing", 0, 1, .5], ["y", fa ? "جابه‌جایی عمودی کلیپ" : "Clip vertical framing", 0, 1, .5], ["scale", fa ? "بزرگ‌نمایی تصویر" : "Picture zoom", 1, 3, 1] ] as const).map(([key, label, min, max, fallback]) => <label key={key}>{label}<input aria-label={label} type="range" dir="ltr" min={min} max={max} step={.01} value={clip.framing?.[key] ?? fallback} disabled={disabled} onChange={(event) => onClipChange({ framing: { ...clip.framing, [key]: Number(event.target.value) } })}/></label>)}<button className="editor-button" disabled={disabled} onClick={() => onClipChange({ framing: undefined })}>{fa ? "وسط‌چین و بازنشانی اندازه" : "Center & reset zoom"}</button></>}
    <label className="studio-check"><input type="checkbox" checked={guides} onChange={(event) => onGuides(event.target.checked)}/>{fa ? "نمایش محدودهٔ امن متن" : "Show text safe area"}</label><p>{fa ? "راهنما فقط در پیش‌نمایش دیده می‌شود. جای تصویر برای هر کلیپ جدا ذخیره می‌شود." : "Guides appear only in preview. Picture position is saved per clip."}</p>
  </section>;
}
