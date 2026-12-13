"use client";

import type { ClipAppearance, TimelineClip } from "@/lib/editor/model";
import { DEFAULT_CLIP_APPEARANCE, resolveClipAppearance } from "@/lib/editor/appearance";
import "./clip-appearance.css";

type AppearanceProps = {
  clip: TimelineClip;
  fa: boolean;
  disabled: boolean;
  onChange: (patch: Partial<TimelineClip>) => void;
};

export function ClipAppearanceControls({ clip, fa, disabled, onChange }: AppearanceProps) {
  const appearance = resolveClipAppearance(clip);
  const fieldId = `appearance-${clip.id}`;
  function patch(values: Partial<ClipAppearance>) { onChange({ appearance: { ...clip.appearance, ...values } }); }

  return <div className="editor-appearance-controls">
    <section className="editor-color-controls" aria-labelledby={`${fieldId}-color-heading`}>
      <div className="editor-appearance-heading"><h3 id={`${fieldId}-color-heading`}>{fa ? "رنگ و نور" : "Color & light"}</h3><button className="editor-appearance-reset" type="button" disabled={disabled} onClick={() => patch({ brightness: 1, contrast: 1, saturation: 1 })}>{fa ? "بازنشانی" : "Reset"}</button></div>
      {([
        ["brightness", fa ? "روشنایی" : "Brightness"],
        ["contrast", fa ? "کنتراست" : "Contrast"],
        ["saturation", fa ? "اشباع رنگ" : "Saturation"],
      ] as const).map(([field, label]) => <label key={field} className="editor-appearance-range" htmlFor={`${fieldId}-${field}`}><span>{label}</span><output htmlFor={`${fieldId}-${field}`} dir="ltr">{Math.round(appearance[field] * 100)}%</output><input id={`${fieldId}-${field}`} aria-label={label} type="range" dir="ltr" min={0} max={2} step={0.01} value={appearance[field]} disabled={disabled} onChange={(event) => patch({ [field]: Number(event.target.value) })}/></label>)}
    </section>

    <section className="editor-fade-controls" aria-labelledby={`${fieldId}-fade-heading`}>
      <h3 id={`${fieldId}-fade-heading`}>{fa ? "محو تصویر" : "Video fades"}</h3>
      <div className="editor-fade-fields">{([
        ["fadeIn", fa ? "ورود (ثانیه)" : "Fade in (seconds)"],
        ["fadeOut", fa ? "خروج (ثانیه)" : "Fade out (seconds)"],
      ] as const).map(([field, label]) => <label key={field} htmlFor={`${fieldId}-${field}`}>{label}<input id={`${fieldId}-${field}`} aria-label={label} type="number" dir="ltr" min={0} max={10} step={0.1} value={appearance[field]} disabled={disabled} onChange={(event) => { const value = event.currentTarget.valueAsNumber; if (Number.isFinite(value) && value >= 0 && value <= 10) patch({ [field]: value }); }}/></label>)}</div>
      <p>{fa ? "محو تصویر روی صدا اثری ندارد؛ زمان آن از طول کلیپ بیشتر نمی‌شود." : "Fades affect picture, not audio. Their duration is limited to the clip length."}</p>
    </section>

    <section className="editor-title-controls" aria-labelledby={`${fieldId}-title-heading`}>
      <div className="editor-appearance-heading"><h3 id={`${fieldId}-title-heading`}>{fa ? "عنوان روی تصویر" : "On-screen title"}</h3><button className="editor-appearance-reset" type="button" disabled={disabled || !appearance.title} onClick={() => patch({ title: "" })}>{fa ? "حذف عنوان" : "Clear title"}</button></div>
      <label className="editor-title-input" htmlFor={`${fieldId}-title`}>{fa ? "متن عنوان" : "Title text"}<textarea id={`${fieldId}-title`} aria-label={fa ? "متن عنوان" : "Title text"} dir="auto" maxLength={120} rows={3} value={appearance.title} placeholder={fa ? "یک عنوان کوتاه برای این کلیپ…" : "A short title for this clip…"} disabled={disabled} onChange={(event) => patch({ title: event.target.value })}/></label>
      <span className="editor-title-count" dir="ltr">{appearance.title.length}/120</span>
      <label className="editor-title-font">{fa ? "فونت عنوان" : "Title font"}<select aria-label={fa ? "فونت عنوان" : "Title font"} disabled={disabled} value={appearance.titleFont} onChange={(event) => patch({ titleFont: event.target.value as ClipAppearance["titleFont"] })}>{["Vazirmatn", "Tahoma", "Arial", "Georgia"].map((font) => <option key={font} value={font}>{font}</option>)}</select></label>
      <div className="editor-title-options"><label htmlFor={`${fieldId}-position`}>{fa ? "جای عنوان" : "Title position"}<select id={`${fieldId}-position`} aria-label={fa ? "جای عنوان" : "Title position"} disabled={disabled} value={appearance.titlePosition} onChange={(event) => patch({ titlePosition: event.target.value as ClipAppearance["titlePosition"] })}><option value="top">{fa ? "بالا" : "Top"}</option><option value="center">{fa ? "وسط" : "Center"}</option><option value="bottom">{fa ? "پایین" : "Bottom"}</option></select></label><label htmlFor={`${fieldId}-color`}>{fa ? "رنگ متن" : "Text color"}<input id={`${fieldId}-color`} aria-label={fa ? "رنگ متن" : "Text color"} type="color" value={appearance.textColor.length === 4 ? `#${appearance.textColor.slice(1).split("").map((digit) => digit + digit).join("")}` : appearance.textColor} disabled={disabled} onChange={(event) => patch({ textColor: event.target.value })}/></label></div>
      <p>{fa ? "عنوان و تنظیمات تصویر در خروجی ویدیو هم اعمال می‌شوند." : "Your title and picture adjustments are included in the video export."}</p>
    </section>
    <button className="editor-button editor-appearance-reset-all" type="button" disabled={disabled} onClick={() => onChange({ appearance: { ...DEFAULT_CLIP_APPEARANCE } })}>{fa ? "بازنشانی رنگ، محو و عنوان" : "Reset color, fades & title"}</button>
  </div>;
}
