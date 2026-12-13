"use client";

import { useEffect, useRef, useState } from "react";
import { frameDimensions } from "@/lib/editor/framing";
import { exportTimeline, ExportVideoError, type ExportFormat } from "@/lib/editor/export-video";
import { createExportVariant, exportVariantFilename, MAX_EXPORT_JOBS, type ExportVariant } from "@/lib/editor/export-queue";
import type { EditorProject } from "@/lib/editor/model";
import { applyPublishPreset, getPublishExportVariant, PUBLISH_PRESETS, type PublishPreset } from "@/lib/editor/publish-presets";
import "./export-queue-presets.css";

type Status = "queued" | "rendering" | "complete" | "cancelled" | "failed";
type Job = { id: string; name: string; preset?: PublishPreset["id"]; options: ExportVariant; snapshot?: EditorProject; status: Status; progress: number; url?: string; error?: string; filename: string };
type Props = { project: EditorProject; fa: boolean; disabled: boolean; formats: ExportFormat[]; onBusyChange: (busy: boolean) => void };

export function ExportQueue({ project, fa, disabled, formats, onBusyChange }: Props) {
  const [jobs, setJobs] = useState<Job[]>([]), [running, setRunning] = useState(false);
  const [aspect, setAspect] = useState<ExportVariant["aspect"]>(project.frame?.aspect || "source");
  const [fit, setFit] = useState<ExportVariant["fit"]>(project.frame?.fit || "contain");
  const [format, setFormat] = useState<ExportFormat>("webm"), [resolution, setResolution] = useState<720 | 1080>(720);
  const [customCrop, setCustomCrop] = useState(false), [x, setX] = useState(.5), [y, setY] = useState(.5), [scale, setScale] = useState(1);
  const list = useRef<Job[]>([]), mounted = useRef(false), runningRef = useRef(false), sequence = useRef(0);
  const active = useRef<{ id: string; abort: AbortController } | null>(null), urls = useRef(new Set<string>());
  const busyCallback = useRef(onBusyChange);
  useEffect(() => { busyCallback.current = onBusyChange; }, [onBusyChange]);
  useEffect(() => {
    mounted.current = true;
    const created = urls.current;
    return () => { mounted.current = false; active.current?.abort.abort(); created.forEach((url) => URL.revokeObjectURL(url)); created.clear(); busyCallback.current(false); };
  }, []);
  function publish(next: Job[]) { list.current = next; if (mounted.current) setJobs(next); }
  function patch(id: string, value: Partial<Job>) { publish(list.current.map((job) => job.id === id ? { ...job, ...value } : job)); }
  const chosenFormat = formats.includes(format) ? format : formats[0] || format;
  const options: ExportVariant = { aspect, fit, resolution, format: chosenFormat, framing: customCrop ? { x, y, scale } : undefined };

  function enqueue() {
    if (disabled || runningRef.current || !project.clips.length || !formats.length || list.current.length >= MAX_EXPORT_JOBS) return;
    const snapshot = createExportVariant(project, options);
    publish([...list.current, { id: crypto.randomUUID(), name: project.name, options, snapshot, status: "queued", progress: 0, filename: exportVariantFilename(project.name, options, ++sequence.current) }]);
  }

  function enqueuePreset(preset: PublishPreset) {
    const supportedFormat = formats.includes(preset.format) ? preset.format : formats.includes(chosenFormat) ? chosenFormat : formats[0];
    if (disabled || runningRef.current || !project.clips.length || !supportedFormat || list.current.length >= MAX_EXPORT_JOBS) return;
    const presetOptions = { ...getPublishExportVariant(preset), format: supportedFormat };
    const snapshot = createExportVariant(applyPublishPreset(project, preset), presetOptions);
    publish([...list.current, { id: crypto.randomUUID(), name: project.name, preset: preset.id, options: presetOptions, snapshot, status: "queued", progress: 0, filename: exportVariantFilename(project.name, presetOptions, ++sequence.current) }]);
  }
  function cancel(id: string) {
    if (active.current?.id === id) active.current.abort.abort();
    else if (list.current.find((job) => job.id === id)?.status === "queued") patch(id, { status: "cancelled", snapshot: undefined });
  }
  function remove(id: string) {
    const job = list.current.find((item) => item.id === id);
    if (!job || job.status === "rendering") return;
    if (job.url) { URL.revokeObjectURL(job.url); urls.current.delete(job.url); }
    publish(list.current.filter((item) => item.id !== id));
  }
  async function start() {
    if (disabled || runningRef.current || !list.current.some((job) => job.status === "queued")) return;
    runningRef.current = true; setRunning(true); busyCallback.current(true);
    try {
      // Retain identities rather than old Job objects so completed/cancelled
      // snapshots can be released while later versions are still rendering.
      for (const id of list.current.map((job) => job.id)) {
        if (!mounted.current) break;
        const job = list.current.find((item) => item.id === id);
        if (job?.status !== "queued" || !job.snapshot) continue;
        const controller = new AbortController(); active.current = { id: job.id, abort: controller };
        patch(job.id, { status: "rendering", progress: 0 });
        try {
          const snapshot = job.snapshot;
          const first = snapshot.assets.find((asset) => asset.id === snapshot.clips[0].assetId);
          const dimensions = frameDimensions(snapshot.frame, first, job.options.resolution);
          const blob = await exportTimeline({ ...snapshot, ...dimensions, format: job.options.format, signal: controller.signal, onProgress: (progress) => { if (mounted.current) patch(job.id, { progress }); } });
          if (!mounted.current || controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
          const url = URL.createObjectURL(blob); urls.current.add(url);
          patch(job.id, { status: "complete", progress: 1, url, snapshot: undefined, error: job.options.format === "mp4" && /opus/i.test(blob.type) ? "opus" : undefined });
        } catch (error) {
          if (mounted.current) patch(job.id, { status: controller.signal.aborted ? "cancelled" : "failed", snapshot: undefined, error: error instanceof ExportVideoError ? error.code : "export-failed" });
        } finally { active.current = null; }
      }
    } finally { runningRef.current = false; if (mounted.current) { setRunning(false); busyCallback.current(false); } }
  }
  const labels: Record<Status, string> = fa ? { queued: "در صف", rendering: "در حال ساخت", complete: "آمادهٔ دریافت", cancelled: "لغوشده", failed: "ناموفق" } : { queued: "Queued", rendering: "Rendering", complete: "Ready to download", cancelled: "Cancelled", failed: "Failed" };
  return <details className="advanced-tools editor-export-queue" open>
    <summary>{fa ? "صف خروجی چندنسخه‌ای" : "Export queue"}<span dir="ltr">{jobs.length} / {MAX_EXPORT_JOBS}</span></summary>
    <div className="advanced-content">
      <p>{fa ? "هر نسخه تنظیمات و تدوین همین لحظه را نگه می‌دارد. قاب، کیفیت و برش جدا انتخاب کن و نسخه‌ها را پشت سر هم بساز. هر فایل آماده را با دکمهٔ دریافت ذخیره کن؛ صف و فایل‌های دریافت‌نشده با بستن یا تغییر پروژه از دست می‌روند." : "Each version captures the current edits. Choose separate framing, quality and crop, then render sequentially. Download each completed file below. The queue and undownloaded files are cleared when this project closes or changes."}</p>
      <div className="advanced-row">
        <label>{fa ? "قاب نسخه" : "Version aspect ratio"}<select value={aspect} disabled={disabled || running} onChange={(event) => setAspect(event.target.value as ExportVariant["aspect"])}><option value="source">{fa ? "نسبت منبع" : "Source ratio"}</option><option value="16:9">16:9</option><option value="9:16">9:16</option><option value="1:1">1:1</option></select></label>
        <label>{fa ? "جای‌گیری نسخه" : "Version picture fit"}<select value={fit} disabled={disabled || running} onChange={(event) => setFit(event.target.value as ExportVariant["fit"])}><option value="contain">{fa ? "نمایش کامل" : "Fit entire picture"}</option><option value="cover">{fa ? "پرکردن قاب" : "Fill frame / crop"}</option></select></label>
        <label>{fa ? "کیفیت نسخه" : "Version resolution"}<select value={resolution} disabled={disabled || running} onChange={(event) => setResolution(Number(event.target.value) as 720 | 1080)}><option value={720}>720p</option><option value={1080}>1080p</option></select></label>
        <label>{fa ? "قالب نسخه" : "Version format"}<select value={chosenFormat} disabled={disabled || running} onChange={(event) => setFormat(event.target.value as ExportFormat)}><option value="webm" disabled={!formats.includes("webm")}>WebM</option><option value="mp4" disabled={!formats.includes("mp4")}>MP4</option></select></label>
      </div>
      <div className="export-social-presets" role="group" aria-label={fa ? "نسخه‌های آمادهٔ انتشار" : "Social publish versions"}>
        <span className="export-social-presets-label">{fa ? "افزودن نسخهٔ آماده" : "Add a publish version"}</span>
        <div className="export-social-presets-buttons">
          {PUBLISH_PRESETS.map((preset) => <button key={preset.id} type="button" className="editor-button" disabled={disabled || running || !project.clips.length || !formats.length || jobs.length >= MAX_EXPORT_JOBS} onClick={() => enqueuePreset(preset)} title={fa ? preset.descriptionFa : preset.description}>
            {fa ? preset.titleFa : preset.title}<small dir="ltr">{preset.aspect} · {preset.resolution}p</small>
          </button>)}
        </div>
        <p>{fa ? "هر دکمه یک snapshot مستقل با قاب و سبک زیرنویس مناسب همان مقصد به صف اضافه می‌کند؛ نسخهٔ فعلی پروژه تغییر نمی‌کند." : "Each button adds an independent snapshot with that destination's frame and caption style; your current project is unchanged."}</p>
      </div>
      <label><span><input type="checkbox" checked={customCrop} disabled={disabled || running} onChange={(event) => setCustomCrop(event.target.checked)}/> {fa ? "برش مستقل این نسخه برای همهٔ کلیپ‌ها" : "Separate crop for this version's main clips"}</span></label>
      {customCrop && <div className="advanced-row">{([{ key: "x", value: x, set: setX, label: fa ? "جای افقی نسخه" : "Version horizontal position", min: 0, max: 1 }, { key: "y", value: y, set: setY, label: fa ? "جای عمودی نسخه" : "Version vertical position", min: 0, max: 1 }, { key: "scale", value: scale, set: setScale, label: fa ? "بزرگ‌نمایی نسخه" : "Version zoom", min: 1, max: 3 }]).map((field) => <label key={field.key}>{field.label}<input type="range" aria-label={field.label} min={field.min} max={field.max} step={.01} value={field.value} dir="ltr" disabled={disabled || running} onChange={(event) => field.set(Number(event.target.value))}/><output dir="ltr">{field.value.toFixed(2)}</output></label>)}</div>}
      <div className="advanced-row"><button className="editor-button" disabled={disabled || running || !project.clips.length || !formats.length || jobs.length >= MAX_EXPORT_JOBS} onClick={enqueue}>{fa ? "افزودن نسخه به صف" : "Add version to queue"}</button><button className="editor-button editor-primary" disabled={disabled || running || !jobs.some((job) => job.status === "queued")} onClick={() => void start()}>{fa ? "شروع صف خروجی" : "Start export queue"}</button>{running && <button className="editor-button" onClick={() => { list.current.filter((job) => job.status === "queued").forEach((job) => cancel(job.id)); active.current?.abort.abort(); }}>{fa ? "لغو همهٔ خروجی‌ها" : "Cancel all exports"}</button>}</div>
      {running && <p role="status">{fa ? "خروجی‌ها به ترتیب و هم‌زمان با طول ویدیو ساخته می‌شوند؛ این زبانه را فعال نگه دار." : "Rendering one version at a time in real time. Keep this tab visible."}</p>}
      <ol className="advanced-list">{jobs.map((job, index) => <li className="editor-export-job" data-state={job.status} key={job.id}>
        <div><b dir="auto">{index + 1}. {job.name} · {job.options.aspect} · {job.options.resolution}p · {job.options.format.toUpperCase()}</b><small role="status">{labels[job.status]}{job.status === "rendering" ? ` · ${Math.round(job.progress * 100)}%` : ""}</small>{job.status === "rendering" && <progress value={job.progress} max={1} aria-label={fa ? `پیشرفت نسخه ${index + 1}` : `Version ${index + 1} progress`}/>}<small>{job.options.fit === "cover" ? (fa ? "پرکردن قاب" : "Fill frame") : (fa ? "نمایش کامل" : "Fit picture")}{job.options.framing ? ` · x=${job.options.framing.x} y=${job.options.framing.y} zoom=${job.options.framing.scale}` : (fa ? " · برش فعلی کلیپ‌ها" : " · Current clip crops")}</small>{job.status === "failed" && <p role="alert">{job.error === "export-tab-hidden" ? (fa ? "زبانه غیرفعال شد؛ در حالت فعال دوباره به صف اضافه کن." : "Tab became hidden. Add the version again and keep this tab visible.") : (fa ? "خروجی ساخته نشد؛ پشتیبانی قالب، فایل و صدا را بررسی و دوباره به صف اضافه کن." : "Export failed. Check format, media and audio support, then add the version again.")}</p>}{job.error === "opus" && job.status === "complete" && <p>{fa ? "صدای MP4 از نوع Opus است؛ سازگاری پخش‌کننده را بررسی کن." : "This MP4 uses Opus audio; check player compatibility."}</p>}</div>
        {job.url && <a className="editor-button editor-primary" href={job.url} download={job.filename}>{fa ? `دریافت نسخه ${index + 1}` : `Download version ${index + 1}`}</a>}
        {(job.status === "queued" || job.status === "rendering") && <button className="editor-button" onClick={() => cancel(job.id)} aria-label={fa ? `لغو نسخه ${index + 1}` : `Cancel version ${index + 1}`}>{fa ? "لغو" : "Cancel"}</button>}
        {job.status !== "rendering" && <button className="editor-button" disabled={disabled && !running} onClick={() => remove(job.id)} aria-label={fa ? `حذف نسخه ${index + 1}` : `Remove version ${index + 1}`}>{fa ? "حذف" : "Remove"}</button>}
      </li>)}</ol>
    </div>
  </details>;
}
