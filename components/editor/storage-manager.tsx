"use client";

import { useEffect, useState } from "react";
import type { EditorProject } from "@/lib/editor/model";
import { listProjects, type ProjectSummary } from "@/lib/editor/storage";
import { createProjectArchive } from "@/lib/editor/archive";
import { removeUnusedMedia, unusedMedia } from "@/lib/editor/project-media";
import "./studio-tools.css";

const size = (value: number) => `${(value / 1024 / 1024).toFixed(1)} MB`;

export function StorageManager({ project, fa, disabled, onChange, onOpenLibrary }: { project: EditorProject; fa: boolean; disabled: boolean; onChange: (project: EditorProject) => void; onOpenLibrary: () => void }) {
  const [estimate, setEstimate] = useState<{ usage?: number; quota?: number }>({});
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [pending, setPending] = useState(false), [message, setMessage] = useState("");
  const unused = unusedMedia(project), unusedBytes = unused.reduce((sum, asset) => sum + asset.blob.size, 0);
  useEffect(() => {
    let current = true;
    const refresh = () => {
      void navigator.storage?.estimate?.().then((value) => { if (current) setEstimate(value); }).catch(() => {});
      void listProjects().then((items) => { if (current) setProjects(items); }).catch(() => {});
    };
    refresh();
    // Autosave is debounced; refresh once more after its normal write window.
    const timer = setTimeout(refresh, 1200);
    return () => { current = false; clearTimeout(timer); };
  }, [project.id, project.assets]);
  async function backup() {
    if (pending || disabled) return;
    setPending(true); setMessage("");
    try {
      const blob = await createProjectArchive(project), url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = `${project.name.replace(/[^\p{L}\p{N}_ -]/gu, "").trim() || "namacut"}.namacut`;
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      setMessage(fa ? "دانلود پشتیبان کامل آغاز شد؛ پیش از حذف، فایل را نگه دار." : "Full backup download started. Keep the file before removing media.");
    } catch { setMessage(fa ? "پشتیبان ساخته نشد؛ رسانه‌ها حفظ شدند." : "Could not create a backup. Your media is intact."); }
    finally { setPending(false); }
  }
  return <section className="studio-storage" aria-labelledby="storage-heading"><div className="studio-section-head"><div><h2 id="storage-heading">{fa ? "فضای پروژه‌ها" : "Project storage"}</h2><p>{fa ? "رسانه‌های بدون استفاده را پیدا کن و پیش از پاک‌سازی پشتیبان بگیر." : "Find unused sources and make a backup before cleaning up."}</p></div><button className="editor-button" disabled={disabled || pending} onClick={onOpenLibrary}>{fa ? "مدیریت همهٔ پروژه‌ها" : "Manage all projects"}</button></div>
    <div className="studio-storage-metrics"><span>{fa ? "رسانه‌های این پروژه" : "This project's media"}<b dir="ltr">{size(project.assets.reduce((sum, asset) => sum + asset.blob.size, 0))}</b></span><span>{fa ? "رسانه‌های بدون استفاده" : "Unused media"}<b dir="ltr">{unused.length} · {size(unusedBytes)}</b></span><span>{fa ? "فضای مصرف‌شدهٔ سایت / سهمیهٔ مرورگر" : "Site usage / browser quota"}<b dir="ltr">{estimate.quota ? `${size(estimate.usage || 0)} / ${size(estimate.quota)}` : "—"}</b></span></div>
    {Boolean(unused.length) && <><ul className="studio-unused">{unused.map((asset) => <li key={asset.id}><span>{asset.name}</span><b dir="ltr">{size(asset.blob.size)}</b></li>)}</ul><div className="studio-tool-actions"><button className="editor-button" disabled={disabled || pending} onClick={() => void backup()}>{pending ? (fa ? "در حال ساخت پشتیبان…" : "Preparing backup…") : (fa ? "پشتیبان پیش از پاک‌سازی" : "Back up before cleanup")}</button><button className="editor-button" disabled={disabled || pending} onClick={() => { if (window.confirm(fa ? "فقط رسانه‌هایی که در هیچ کلیپ یا لایه‌ای نیستند حذف شوند؟ بهتر است فایل پشتیبان را نگه داشته باشی. امکان واگرد وجود دارد." : "Remove only sources unused by any clip or layer? Keep a backup first. You can undo this change.")) { onChange(removeUnusedMedia(project)); setMessage(fa ? "رسانه‌های بدون استفاده حذف شدند؛ برای بازگشت از واگرد استفاده کن." : "Unused media removed. Undo restores it."); } }}>{fa ? "حذف رسانه‌های بدون استفاده" : "Remove unused media"}</button></div></>}
    {!unused.length && <p>{fa ? "همهٔ رسانه‌های فعلی در تایم‌لاین یا لایه‌ها استفاده شده‌اند." : "All current sources are used by the timeline or layers."}</p>}
    <details><summary>{fa ? "حجم رسانهٔ پروژه‌های ذخیره‌شده" : "Saved project media sizes"}</summary><ul className="studio-unused">{projects.map((item) => <li key={item.id}><span>{item.id === project.id ? project.name : item.name}</span><b dir="ltr">{size(item.id === project.id ? project.assets.reduce((sum, asset) => sum + asset.blob.size, 0) : item.mediaBytes)}</b></li>)}</ul></details><p>{fa ? "سهمیه تخمینی است و برای همهٔ پروژه‌های همین سایت مشترک است. آزادشدن فضای مرورگر ممکن است پس از پایان ذخیره و رهاشدن تاریخچهٔ واگرد انجام شود." : "Quota is an estimate shared by this site's projects. Browser space may be released after saving and undo history is discarded."}</p>{message && <p role="status">{message}</p>}
  </section>;
}
