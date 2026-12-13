"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { formatTime, type EditorProject } from "@/lib/editor/model";
import { CloudProjectError, deleteCloudProject, downloadProjectBackup, listCloudProjects, uploadProjectBackup, type CloudProject, type CloudProjectErrorCode } from "@/lib/editor/cloud-projects";
import { saveProject, setActiveProject } from "@/lib/editor/storage";
import { EditorIcon } from "./editor-icons";
import "./project-library.css";
import "./cloud-projects.css";

type CloudProjectsProps = { fa: boolean; currentProject: EditorProject; disabled?: boolean; onOpen: (project: EditorProject) => void; onClose: () => void };

/** This dialog never uploads on mount. The user must explicitly choose Upload. */
export function CloudProjects({ fa, currentProject, disabled = false, onOpen, onClose }: CloudProjectsProps) {
  const configured = isSupabaseConfigured();
  const [projects, setProjects] = useState<CloudProject[]>([]);
  const [loading, setLoading] = useState(configured);
  const [pending, setPending] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<CloudProjectErrorCode | "local-save-failed" | null>(configured ? null : "setup-required");
  const [message, setMessage] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const operationActive = useRef(false);
  const busy = disabled || pending !== null;

  useEffect(() => {
    mounted.current = true;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    if (configured) void listCloudProjects().then((items) => {
      if (mounted.current) { setProjects(items); setLoading(false); }
    }).catch((reason) => {
      if (mounted.current) { setError(reason instanceof CloudProjectError ? reason.code : "cloud-unavailable"); setLoading(false); }
    });
    return () => { mounted.current = false; abortRef.current?.abort(); dialog?.close(); opener?.focus(); };
  }, [configured]);

  async function refresh() {
    const items = await listCloudProjects();
    if (mounted.current) setProjects(items);
  }

  async function perform(name: string, action: (signal: AbortSignal) => Promise<void>) {
    if (disabled || operationActive.current) return;
    operationActive.current = true;
    const abort = new AbortController(); abortRef.current = abort;
    setPending(name); setProgress(0); setError(null); setMessage("");
    try { await action(abort.signal); }
    catch (reason) {
      if (mounted.current) {
        if (reason instanceof DOMException && reason.name === "AbortError") setMessage(fa ? "عملیات متوقف شد." : "Transfer stopped.");
        else setError(reason instanceof CloudProjectError ? reason.code : "cloud-unavailable");
      }
    } finally {
      operationActive.current = false; abortRef.current = null;
      if (mounted.current) { setPending(null); setLoading(false); }
    }
  }

  function upload() {
    void perform("upload", async (signal) => {
      const record = await uploadProjectBackup(currentProject, { signal, onProgress: (value) => { if (mounted.current) setProgress(value); } });
      await refresh();
      if (mounted.current) setMessage(record.cleanupPending
        ? (fa ? "نسخهٔ تازه ذخیره شد؛ پاک‌سازی بعضی قطعه‌های نسخهٔ قبلی هنوز انجام نشده است." : "New backup saved. Some chunks from the previous revision still need cleanup.")
        : (fa ? "پروژه و رسانه‌ها در پشتیبان خصوصی حسابت ذخیره شدند." : "Project and media saved to your private account backup."));
    });
  }

  function restore(item: CloudProject) {
    void perform(`restore:${item.id}`, async (signal) => {
      const project = await downloadProjectBackup(item, { signal, onProgress: (value) => { if (mounted.current) setProgress(value); } });
      if (!mounted.current) return;
      try { await saveProject(project); await setActiveProject(project.id); }
      catch { setError("local-save-failed"); return; }
      if (mounted.current) { onOpen(project); onClose(); }
    });
  }

  function remove(item: CloudProject) {
    if (busy || !window.confirm(fa ? `پشتیبان ابری «${item.name}» و رسانه‌هایش حذف شوند؟ نسخه‌های محلی تغییری نمی‌کنند.` : `Delete the cloud backup “${item.name}” and its media? Local projects will remain available.`)) return;
    void perform(`delete:${item.id}`, async () => {
      await deleteCloudProject(item); await refresh();
      if (mounted.current) setMessage(fa ? "پشتیبان ابری حذف شد." : "Cloud backup deleted.");
    });
  }

  function errorText() {
    const messages: Record<CloudProjectErrorCode | "local-save-failed", [string, string]> = {
      "setup-required": ["پشتیبان‌گیری ابری هنوز راه‌اندازی نشده است. فعلاً از فایل پشتیبان در بخش پروژه‌های من استفاده کن.", "Cloud backups are not configured yet. Use file backups in My projects for now."],
      "sign-in-required": ["برای دیدن و ذخیرهٔ پشتیبان خصوصی، ابتدا وارد حسابت شو.", "Sign in to view and save private backups."],
      "cloud-unavailable": ["ارتباط با پشتیبان ابری برقرار نشد. اتصال را بررسی و دوباره تلاش کن.", "Could not reach cloud backups. Check your connection and retry."],
      "invalid-backup": ["پشتیبان ابری معتبر یا کامل نیست. پروژهٔ محلی فعلی حفظ شد.", "This cloud backup is invalid or incomplete. Your current local project is intact."],
      "stale-backup": ["این نسخه در دستگاه دیگری تغییر کرده است. فهرست را تازه‌سازی کن.", "This backup changed on another device. Refresh the list."],
      "upload-status-unknown": ["پاسخ نهایی سرور دریافت نشد. پیش از بارگذاری دوباره، فهرست را تازه‌سازی کن؛ ممکن است پشتیبان ذخیره شده باشد.", "The final server response was lost. Refresh before retrying; the backup may already be saved."],
      "cleanup-incomplete": ["فهرست ابری به‌روزرسانی شد، اما حذف بعضی فایل‌ها کامل نشد. حذف همین مورد را دوباره امتحان کن.", "The backup entry was removed, but some files remain. Retry deleting this item to finish cleanup."],
      "local-save-failed": ["پشتیبان دریافت شد، اما در مرورگر جا نشد یا ذخیره نشد. فضای ذخیرهٔ دستگاه را بررسی کن؛ نسخهٔ ابری حفظ شده است.", "The backup downloaded but could not be saved locally. Check browser storage; the cloud copy is intact."],
    };
    return error ? messages[error][fa ? 0 : 1] : "";
  }

  const canTransfer = configured && error !== "setup-required" && error !== "sign-in-required";
  const transferring = pending === "upload" || pending?.startsWith("restore:");

  return <dialog className="project-library cloud-projects" ref={dialogRef} aria-labelledby="cloud-projects-title" aria-describedby="cloud-projects-description" aria-busy={busy || loading} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }} onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="project-library-inner">
      <header className="project-library-header"><div><span className="project-library-eyebrow">NAMACUT / {fa ? "پشتیبان خصوصی" : "PRIVATE BACKUPS"}</span><h2 id="cloud-projects-title">{fa ? "پروژه‌های ابری" : "Cloud projects"}</h2></div><button className="editor-button project-library-close" onClick={onClose} disabled={busy} aria-label={fa ? "بستن پروژه‌های ابری" : "Close cloud projects"}>×</button></header>
      <p id="cloud-projects-description" className="project-library-description">{fa ? "پروژه و رسانه‌های آن فقط با انتخاب «ذخیرهٔ نسخهٔ ابری» به حساب خصوصی تو فرستاده می‌شوند. آخرین پشتیبان همین پروژه به‌روزرسانی می‌شود." : "Choose Save cloud backup to send this project and its media to your private account. This updates the latest cloud backup of this project."}</p>
      <div className="cloud-projects-current"><span>{fa ? "پروژهٔ باز" : "Current project"}</span><strong>{currentProject.name || (fa ? "پروژهٔ بی‌نام" : "Untitled project")}</strong></div>
      <div className="project-library-toolbar"><button className="editor-button editor-primary" disabled={busy || loading || !canTransfer} onClick={upload}><EditorIcon name="upload"/>{fa ? "ذخیرهٔ نسخهٔ ابری" : "Save cloud backup"}</button><button className="editor-button" disabled={busy || loading || !configured} onClick={() => { setLoading(true); void perform("refresh", refresh); }}>{fa ? "تازه‌سازی" : "Refresh"}</button>{error === "sign-in-required" && <Link className="editor-button" href="/login?next=%2Fworkspace">{fa ? "ورود به حساب" : "Sign in"}</Link>}</div>
      {error && <div className="project-library-error" role="alert">{errorText()}</div>}
      {message && <div className="project-library-status" role="status">{message}</div>}
      {(loading || pending) && <div className="project-library-status cloud-projects-progress" role="status"><span>{pending === "upload" ? (fa ? "در حال ساخت و فرستادن پشتیبان…" : "Preparing and uploading backup…") : pending?.startsWith("restore:") ? (fa ? "در حال دریافت پشتیبان…" : "Downloading backup…") : (fa ? "کمی صبر کن…" : "Please wait…")}</span>{transferring && <><progress value={progress} max={1} aria-label={fa ? "پیشرفت انتقال" : "Transfer progress"}/><b dir="ltr">{Math.round(progress * 100)}%</b><button className="editor-button" onClick={() => abortRef.current?.abort()}>{fa ? "لغو پس از قطعهٔ جاری" : "Cancel after current chunk"}</button></>}</div>}
      {!loading && !projects.length && !error && <div className="project-library-empty"><EditorIcon name="save"/><h3>{fa ? "هنوز پشتیبان ابری نداری" : "No cloud backups yet"}</h3><p>{fa ? "با ذخیرهٔ نسخهٔ ابری، پروژه را در دستگاه دیگر هم می‌توانی بازیابی کنی." : "Save a cloud backup to restore your work on another device."}</p></div>}
      <ul className="project-library-list">{projects.map((item) => <li className="project-library-item" key={item.id}><div className="project-library-item-title"><span className="project-library-item-icon"><EditorIcon name="film"/></span><div><h3>{item.name || (fa ? "پروژهٔ بی‌نام" : "Untitled project")}</h3><p><span>{item.clip_count.toLocaleString(fa ? "fa-IR" : "en-US")} {fa ? "کلیپ" : "clips"}</span><span dir="ltr">{formatTime(item.duration)}</span><span dir="ltr">{(item.archive_bytes / (1024 * 1024)).toFixed(1)} MB</span></p></div></div><div className="project-library-item-footer"><time dateTime={item.updated_at}>{new Intl.DateTimeFormat(fa ? "fa-IR" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(Date.parse(item.updated_at))}</time><div><button className="editor-button" disabled={busy} onClick={() => restore(item)}><EditorIcon name="download"/>{fa ? "بازیابی یک کپی محلی" : "Restore local copy"}</button><button className="editor-button project-library-delete" disabled={busy} aria-label={fa ? `حذف پشتیبان ${item.name}` : `Delete backup ${item.name}`} onClick={() => remove(item)}><EditorIcon name="trash"/></button></div></div></li>)}</ul>
      <footer className="project-library-footer">{fa ? "نسخهٔ ابری خصوصی است، اما رمزگذاری سرتاسری ندارد. برای اطمینان، یک فایل پشتیبان مستقل هم نگه دار." : "Cloud backups are private but are not end-to-end encrypted. Keep an independent file backup too."}</footer>
    </div>
  </dialog>;
}
