"use client";

import { useState } from "react";
import Image from "next/image";
import { applyPublishPreset, getPublishExportVariant, PUBLISH_PRESETS, type PublishDestination, type PublishPreset } from "@/lib/editor/publish-presets";
import type { EditorProject } from "@/lib/editor/model";
import "./publish-workflow.css";

export function PublishWorkflow({ project, fa, disabled, onApply }: { project: EditorProject; fa: boolean; disabled: boolean; onApply: (project: EditorProject, preset: PublishPreset) => void }) {
  const currentAspect = project.frame?.aspect;
  const initial = currentAspect === "9:16" ? "reels" : currentAspect === "16:9" ? "youtube" : "reels";
  const [selected, setSelected] = useState<PublishDestination>(initial);
  const preset = PUBLISH_PRESETS.find((item) => item.id === selected)!;
  const variant = getPublishExportVariant(preset);
  const dimensions = variant.aspect === "9:16" ? [9, 16] : variant.aspect === "1:1" ? [1, 1] : [16, 9];
  const previewText = fa ? "نمونهٔ زیرنویس فارسی" : "Sample captions";
  const logo = project.branding?.logoDataUrl;

  return <details className="publish-workflow" open dir={fa ? "rtl" : "ltr"}>
    <summary>{fa ? "آماده‌سازی برای انتشار" : "Ready to publish"}<span>{fa ? "پیشنهاد قاب و خروجی" : "Frame & export presets"}</span></summary>
    <div className="publish-workflow-body">
      <p className="publish-workflow-intro">{fa ? "مقصد را انتخاب کن؛ قبل از اعمال، قاب و جای متن را ببین." : "Choose a destination and preview its frame and text placement before applying."}</p>
      <div className="publish-destinations" role="group" aria-label={fa ? "مقصد انتشار" : "Publish destination"}>
        {PUBLISH_PRESETS.map((item) => <button key={item.id} type="button" className="publish-destination" aria-pressed={selected === item.id} disabled={disabled} onClick={() => setSelected(item.id)}>
          <span className="publish-destination-name">{fa ? item.titleFa : item.title}</span>
          <span className="publish-destination-meta" dir="ltr">{item.aspect} · {item.resolution}p</span>
        </button>)}
      </div>
      <div className="publish-preview-row">
        <div className="publish-preview-shell" aria-label={fa ? `پیش‌نمایش چیدمان ${preset.titleFa}` : `${preset.title} layout preview`} role="img">
          <div className="publish-preview-frame" data-caption-position={preset.subtitleStyle.position || "bottom"} style={{ aspectRatio: `${dimensions[0]}/${dimensions[1]}` }}>
            <span className="publish-preview-background" aria-hidden="true"/>
            <span className="publish-preview-safe" style={{ insetBlock: `${preset.safeInset * 100}%` }} aria-hidden="true"/>
            {logo ? <Image className="publish-preview-logo" src={logo} alt="" width={32} height={32} unoptimized/> : <span className="publish-preview-logo-placeholder">{fa ? "لوگو" : "LOGO"}</span>}
            <span className="publish-preview-caption" style={{ fontSize: `${Math.max(8, Math.round((preset.subtitleStyle.fontSize ?? 0.04) * 240))}px` }} dir="auto">{previewText}</span>
          </div>
          <span className="publish-preview-label">{fa ? "طرح قاب و محدودهٔ امن" : "Frame & safe-area layout"}</span>
        </div>
        <div className="publish-preview-copy">
          <strong>{fa ? preset.titleFa : preset.title}</strong>
          <p>{fa ? preset.descriptionFa : preset.description}</p>
          <p className="publish-export-spec" dir="ltr">{variant.aspect} · {variant.fit === "cover" ? (fa ? "پرکردن قاب" : "Fill frame") : (fa ? "حفظ تصویر کامل" : "Fit picture")} · {variant.resolution}p · {variant.format.toUpperCase()}</p>
        </div>
      </div>
      <button className="editor-button editor-primary publish-apply" type="button" disabled={disabled} onClick={() => onApply(applyPublishPreset(project, preset), preset)}>
        {fa ? "اعمال پیشنهاد و دیدن در پیش‌نمایش اصلی" : "Apply and preview in the editor"}
      </button>
      <p className="publish-workflow-note">{fa ? "قاب و سبک زیرنویس روی پروژه اعمال می‌شود؛ متن و زمان زیرنویس‌ها و فایل‌های اصلی حفظ می‌شوند. تنظیم خروجی قابل‌تغییر است." : "Applies the frame and caption style while keeping caption text, timing, and source files. Export settings remain editable."}</p>
    </div>
  </details>;
}
