"use client";

import { useEffect, useRef, useState } from "react";
import type { EditorProject } from "@/lib/editor/model";
import { deleteRevision, hasRevisionWarning, listRevisions, loadRevision, MAX_REVISIONS, saveRevision, type ProjectRevision } from "@/lib/editor/revisions";
import "./advanced-tools.css";

export function VersionHistory({ project, fa, disabled, onRestore, onBusyChange }: { project: EditorProject; fa: boolean; disabled: boolean; onRestore: (project: EditorProject) => Promise<void> | void; onBusyChange?: (busy: boolean) => void }) {
  const [items, setItems] = useState<ProjectRevision[]>([]), [name, setName] = useState("");
  const [pending, setPending] = useState(false), [error, setError] = useState("");
  const latest = useRef(project), mounted = useRef(false), busy = useRef(false), busyCallback = useRef(onBusyChange);
  useEffect(() => { latest.current = project; busyCallback.current = onBusyChange; }, [project, onBusyChange]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (busy.current) busyCallback.current?.(false); }; }, []);
  useEffect(() => {
    let current = true;
    const refresh = () => { void listRevisions(project.id).then((value) => { if (current) setItems(value); }).catch(() => { if (current) setError(fa ? "تاریخچه قابل خواندن نیست؛ پروژهٔ اصلی تغییری نکرد." : "History could not be read. Your main project is unchanged."); }); };
    refresh(); const timer = setTimeout(refresh, 1600);
    return () => { current = false; clearTimeout(timer); };
  }, [project.id, project.updatedAt, fa]);
  async function perform(action: () => Promise<void>) {
    if (busy.current || disabled) return; busy.current = true; setPending(true); setError(""); busyCallback.current?.(true); const id = project.id;
    try { await action(); const value = await listRevisions(id); if (mounted.current && latest.current.id === id) setItems(value); }
    catch { if (mounted.current && latest.current.id === id) setError(fa ? "عملیات تاریخچه انجام نشد؛ فضای مرورگر را بررسی کن. نسخهٔ فعلی حفظ شد." : "History operation failed. Check browser storage. Your current version is intact."); }
    finally { busy.current = false; if (mounted.current) { setPending(false); busyCallback.current?.(false); } }
  }
  return <details className="advanced-tools editor-version-history"><summary>{fa ? "تاریخچهٔ نسخه‌های پروژه" : "Project version history"}<span dir="ltr">{items.length} / {MAX_REVISIONS}</span></summary><div className="advanced-content"><p>{fa ? "نسخه‌های نام‌دار و نقاط بازگشت خودکار در همین مرورگر، همراه رسانه‌ها نگه داشته می‌شوند. پس از تغییر، حداکثر هر پنج دقیقه یک نقطهٔ بازگشت ساخته می‌شود. قدیمی‌ترین نسخه پس از سقف ۱۲ نسخه حذف می‌شود؛ نسخه‌های مهم را فایل پشتیبان بگیر." : "Named versions and automatic checkpoints include media in this browser. Changed projects get a checkpoint at most every five minutes. Only the newest 12 versions are retained; download backups of important milestones."}</p>
    <form className="advanced-row" onSubmit={(event) => { event.preventDefault(); void perform(async () => { await saveRevision(project, name); setName(""); }); }}><label>{fa ? "نام نسخه" : "Version name"}<input aria-label={fa ? "نام نسخه" : "Version name"} value={name} maxLength={60} disabled={disabled || pending} onChange={(event) => setName(event.target.value)} placeholder={fa ? "مثلاً پیش از اصلاح رنگ" : "e.g. Before color grading"}/></label><button className="editor-button" disabled={disabled || pending || !name.trim()}>{fa ? "ذخیرهٔ نسخه" : "Save version"}</button></form>
    {error && <p role="alert">{error}</p>}{hasRevisionWarning(project.id) && <p role="status">{fa ? "آخرین نقطهٔ بازگشت خودکار ذخیره نشد؛ ذخیرهٔ اصلی مستقل است. فضا را بررسی کن." : "The last automatic checkpoint could not be saved. Main-project saving is independent. Check available space."}</p>}
    <ul className="advanced-list">{items.map((item) => <li key={item.id}><div><b>{item.automatic ? (fa ? "نقطهٔ بازگشت خودکار" : "Automatic checkpoint") : item.name}</b><small>{new Intl.DateTimeFormat(fa ? "fa-IR" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(item.createdAt)} · {(item.mediaBytes / 1024 / 1024).toFixed(1)} MB</small></div><button className="editor-button" disabled={disabled || pending} aria-label={`${fa ? "بازیابی نسخه" : "Restore version"} ${item.name}`} onClick={() => { if (window.confirm(fa ? "به این نسخه برگردیم؟ پیش از بازیابی، نسخهٔ فعلی جداگانه در تاریخچه ذخیره می‌شود." : "Restore this version? Your current project will first be saved as a separate history entry.")) void perform(async () => { const restored = await loadRevision(item.id, project.id); if (!mounted.current || latest.current.id !== project.id) return; await saveRevision(latest.current, fa ? "پیش از بازیابی" : "Before restore"); if (mounted.current && latest.current.id === project.id) await onRestore(restored); }); }}>{fa ? "بازیابی" : "Restore"}</button><button className="editor-button" disabled={disabled || pending} aria-label={`${fa ? "حذف نسخه" : "Delete version"} ${item.name}`} onClick={() => { if (window.confirm(fa ? "فقط این نسخه از تاریخچه حذف شود؟ پروژهٔ باز حفظ می‌شود." : "Delete only this history version? The open project is kept.")) void perform(() => deleteRevision(item.id, project.id)); }}>{fa ? "حذف" : "Delete"}</button></li>)}</ul><p>{fa ? "تاریخچه نسخهٔ ابری یا پشتیبان مستقل نیست و بخشی از سهمیهٔ همین سایت را مصرف می‌کند." : "History is not a cloud or independent backup and uses this site's storage quota."}</p></div></details>;
}
