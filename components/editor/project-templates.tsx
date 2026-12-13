"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { Branding, ClipAppearance, EditorProject } from "@/lib/editor/model";
import { applyTemplate, BUILTIN_TEMPLATES, captureTemplate, loadTemplates, MAX_LOGO_DATA_LENGTH, MAX_PERSONAL_TEMPLATES, saveTemplates, TemplateError, type EditorTemplate } from "@/lib/editor/templates";
import "./project-templates.css";

type Props = { project: EditorProject; fa: boolean; disabled: boolean; onChange: (project: EditorProject) => void };
const FONTS = ["Tahoma", "Arial", "Georgia", "Vazirmatn"] as const;

async function logoData(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || !file.size || file.size > 4 * 1024 * 1024) throw new Error("invalid-logo");
  const url = URL.createObjectURL(file);
  const image = new window.Image();
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { image.onload = null; image.onerror = null; reject(new Error("logo-timeout")); }, 10000);
      image.onload = () => { clearTimeout(timer); resolve(); };
      image.onerror = () => { clearTimeout(timer); reject(new Error("invalid-logo")); };
      image.src = url;
    });
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40_000_000) throw new Error("invalid-logo");
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 512 / image.naturalWidth, 512 / image.naturalHeight);
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d"); if (!context) throw new Error("invalid-logo");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let data = canvas.toDataURL("image/png");
    if (data.length > MAX_LOGO_DATA_LENGTH) data = canvas.toDataURL("image/webp", 0.86);
    if (data.length > MAX_LOGO_DATA_LENGTH) throw new Error("invalid-logo");
    return data;
  } finally { image.src = ""; URL.revokeObjectURL(url); }
}

export function ProjectTemplates({ project, fa, disabled, onChange }: Props) {
  const [personal, setPersonal] = useState<EditorTemplate[]>([]);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadingLogo, setLoadingLogo] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(project);
  const mounted = useRef(false);
  const appearance = { ...project.templateAppearance, ...project.clips[0]?.appearance };
  const busy = disabled || loadingLogo;
  useEffect(() => { latest.current = project; }, [project]);
  useEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(() => {
      if (!mounted.current) return;
      try { setPersonal(loadTemplates()); setLoaded(true); }
      catch { setLoaded(false); setError(fa ? "قالب‌های ذخیره‌شده قابل خواندن نیستند؛ برای حفظ داده‌های قبلی ذخیرهٔ قالب تازه متوقف است." : "Saved templates could not be read. Saving is paused to protect the existing data."); }
    });
    return () => { mounted.current = false; };
  }, [fa]);

  function showStorageError(reason: unknown) {
    const code = reason instanceof TemplateError ? reason.code : "storage-unavailable";
    setError(code === "storage-full" ? (fa ? "فضای قالب‌ها پر شده است. چند قالب غیرضروری را حذف کن؛ لوگوی پروژهٔ فعلی حفظ شد." : "Template storage is full. Remove unused templates; your current project logo is intact.") : code === "template-limit" ? (fa ? "حداکثر ۲۰ قالب شخصی می‌توان ذخیره کرد." : "You can save up to 20 personal templates.") : (fa ? "ذخیرهٔ قالب ممکن نشد؛ دسترسی مرورگر به حافظه را بررسی کن." : "Could not save the template. Check browser storage access."));
  }
  function patchAppearance(patch: Partial<ClipAppearance>) {
    const defaults = { ...appearance, ...patch };
    const { title, ...other } = patch;
    onChange({ ...project, templateAppearance: defaults, clips: project.clips.map((clip, index) => ({ ...clip, appearance: { ...clip.appearance, ...other, ...(index === 0 && title !== undefined ? { title } : {}) } })) });
  }
  function patchBranding(patch: Partial<Branding>) { onChange({ ...project, branding: { ...project.branding, ...patch } }); }
  async function importLogo(file: File | undefined) {
    if (!file || busy) return;
    const projectId = project.id;
    setLoadingLogo(true); setError(""); setMessage("");
    try {
      const data = await logoData(file);
      if (!mounted.current || latest.current.id !== projectId) return;
      onChange({ ...latest.current, branding: { ...latest.current.branding, logoDataUrl: data, logoX: latest.current.branding?.logoX ?? 0.04, logoY: latest.current.branding?.logoY ?? 0.04, logoWidth: latest.current.branding?.logoWidth ?? 0.15 } });
      setMessage(fa ? "لوگو اضافه شد؛ در پیش‌نمایش و خروجی نمایش داده می‌شود." : "Logo added to preview and export.");
    } catch { if (mounted.current && latest.current.id === projectId) setError(fa ? "یک PNG، JPEG یا WebP معتبر تا ۴ مگابایت انتخاب کن. لوگو هنگام ذخیره به حداکثر ۵۱۲ پیکسل کوچک می‌شود." : "Choose a valid PNG, JPEG or WebP up to 4 MiB. Logos are resized to at most 512 pixels."); }
    finally { if (mounted.current) setLoadingLogo(false); }
  }
  function applyChosenTemplate(template: EditorTemplate) {
    if (busy) return;
    onChange(applyTemplate(project, template));
    setError(""); setMessage(fa ? `قالب «${template.name}» اعمال شد؛ با واگرد می‌توانی برگردی.` : `Applied “${template.name}”. Use Undo to revert.`);
  }

  return <details className="editor-templates" open>
    <summary>{fa ? "قالب‌ها و هویت تصویری" : "Templates & branding"}</summary>
    <div className="editor-template-content"><p className="editor-template-hint">{fa ? "فونت، رنگ، عنوان آغازین، قاب خروجی، ظاهر زیرنویس و لوگو را یک‌بار تنظیم و برای پروژه‌های بعد ذخیره کن. قالب‌ها در همین مرورگر می‌مانند و رسانه‌های پروژه را کپی نمی‌کنند." : "Save your font, color, opening title, output frame, subtitle style and logo for later projects. Templates stay in this browser and contain no project media."}</p>
      <div className="editor-template-presets">{BUILTIN_TEMPLATES.map((template) => <button key={template.id} className="editor-button" disabled={busy} onClick={() => applyChosenTemplate(template)}>{template.id === "builtin-education" ? (fa ? "آموزش" : "Education") : template.id === "builtin-product" ? (fa ? "معرفی محصول" : "Product") : (fa ? "ولاگ" : "Vlog")}</button>)}</div>
      <div className="editor-template-settings"><label>{fa ? "عنوان آغازین" : "Opening title"}<input aria-label={fa ? "عنوان آغازین قالب" : "Template opening title"} type="text" dir="auto" maxLength={120} value={appearance.title || ""} disabled={busy} onChange={(event) => patchAppearance({ title: event.target.value })}/></label><label>{fa ? "فونت عنوان" : "Title font"}<select aria-label={fa ? "فونت عنوان قالب" : "Template title font"} value={appearance.titleFont || "Tahoma"} disabled={busy} onChange={(event) => patchAppearance({ titleFont: event.target.value as ClipAppearance["titleFont"] })}>{FONTS.map((font) => <option key={font} value={font}>{font}</option>)}</select></label><label>{fa ? "رنگ عنوان" : "Title color"}<input aria-label={fa ? "رنگ عنوان قالب" : "Template title color"} type="color" value={appearance.textColor?.length === 4 ? `#${appearance.textColor.slice(1).split("").map((digit) => digit + digit).join("")}` : appearance.textColor || "#ffffff"} disabled={busy} onChange={(event) => patchAppearance({ textColor: event.target.value })}/></label></div>
      <div className="editor-template-logo"><div className="editor-template-logo-actions"><button className="editor-button" disabled={busy} onClick={() => input.current?.click()}>{loadingLogo ? (fa ? "در حال آماده‌سازی…" : "Preparing…") : (fa ? "افزودن لوگو" : "Import logo")}</button><input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp" aria-label={fa ? "فایل لوگو" : "Logo image file"} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void importLogo(file); }}/>{project.branding?.logoDataUrl && <><Image className="editor-template-logo-preview" src={project.branding.logoDataUrl} alt={fa ? "لوگوی پروژه" : "Project logo"} width={80} height={56} unoptimized/><button className="editor-button editor-danger" disabled={busy} onClick={() => onChange({ ...project, branding: undefined })}>{fa ? "حذف لوگو" : "Remove logo"}</button></>}</div>
        {project.branding?.logoDataUrl && <div className="editor-template-logo-controls">{([
          ["logoX", fa ? "جای افقی لوگو" : "Logo horizontal position", 0, 1, 0.04],
          ["logoY", fa ? "جای عمودی لوگو" : "Logo vertical position", 0, 1, 0.04],
          ["logoWidth", fa ? "اندازهٔ لوگو" : "Logo size", 0.05, 0.5, 0.15],
        ] as const).map(([field, label, min, max, fallback]) => <label key={field}>{label}<input aria-label={label} type="range" dir="ltr" min={min} max={max} step={0.01} value={project.branding?.[field] ?? fallback} disabled={busy} onChange={(event) => patchBranding({ [field]: Number(event.target.value) })}/></label>)}</div>}
      </div>
      <form className="editor-template-save" onSubmit={(event) => {
        event.preventDefault(); if (busy || !loaded || !name.trim()) return;
        try { const next = [...personal, captureTemplate(project, name)]; saveTemplates(next); setPersonal(next); setName(""); setError(""); setMessage(fa ? "قالب شخصی ذخیره شد." : "Personal template saved."); }
        catch (reason) { showStorageError(reason); }
      }}><label htmlFor="personal-template-name">{fa ? "نام قالب شخصی" : "Personal template name"}<input id="personal-template-name" type="text" dir="auto" maxLength={60} value={name} disabled={busy || !loaded} onChange={(event) => setName(event.target.value)} placeholder={fa ? "مثلاً آموزش‌های من" : "e.g. My tutorials"}/></label><button className="editor-button editor-primary" type="submit" disabled={busy || !loaded || !name.trim() || personal.length >= MAX_PERSONAL_TEMPLATES}>{fa ? "ذخیرهٔ قالب" : "Save template"}</button><span dir="ltr">{personal.length} / 20</span></form>
      {error && <p className="editor-template-error" role="alert">{error}</p>}{message && <p className="editor-template-status" role="status">{message}</p>}
      {!!personal.length && <ul className="editor-personal-templates">{personal.map((template) => <li key={template.id}><span>{template.name}</span><button className="editor-button" disabled={busy} onClick={() => applyChosenTemplate(template)} aria-label={`${fa ? "اعمال قالب" : "Apply template"} ${template.name}`}>{fa ? "اعمال" : "Apply"}</button><button className="editor-button editor-danger" disabled={busy} onClick={() => {
        if (!window.confirm(fa ? `قالب «${template.name}» حذف شود؟ پروژه‌ها تغییری نمی‌کنند.` : `Delete template “${template.name}”? Projects are unchanged.`)) return;
        try { const next = personal.filter((item) => item.id !== template.id); saveTemplates(next); setPersonal(next); setError(""); }
        catch (reason) { showStorageError(reason); }
      }} aria-label={`${fa ? "حذف قالب" : "Delete template"} ${template.name}`}>{fa ? "حذف" : "Delete"}</button></li>)}</ul>}
    </div>
  </details>;
}
