"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { formatTime, type EditorProject } from "@/lib/editor/model";
import { deleteProject, duplicateProject, listProjects, loadProject, saveProject, setActiveProject, type ProjectSummary } from "@/lib/editor/storage";
import { createProjectArchive, MAX_ARCHIVE_BYTES, ProjectArchiveError, restoreProjectArchive } from "@/lib/editor/archive";
import { EditorIcon } from "./editor-icons";
import "./project-library.css";

type ProjectLibraryProps = {
  currentId: string;
  disabled?: boolean;
  fa: boolean;
  onOpen: (project: EditorProject) => void;
  onNew: () => void;
  onClose: () => void;
};

function bytesLabel(bytes: number, fa: boolean) {
  const value = bytes < 1024 * 1024 ? bytes / 1024 : bytes / (1024 * 1024);
  return `${new Intl.NumberFormat(fa ? "fa-IR" : "en-US", { maximumFractionDigits: 1 }).format(value)} ${bytes < 1024 * 1024 ? "KB" : "MB"}`;
}

/** Parent flushes the current editor before mounting this modal. */
export function ProjectLibrary({ currentId, disabled = false, fa, onOpen, onNew, onClose }: ProjectLibraryProps) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  const inProgress = useRef(false);
  const busy = disabled || pending !== null;

  useEffect(() => {
    mounted.current = true;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    void listProjects().then((items) => {
      if (mounted.current) { setProjects(items); setLoading(false); }
    }).catch(() => {
      if (mounted.current) { setError("storage"); setLoading(false); }
    });
    return () => {
      mounted.current = false;
      dialog?.close();
      opener?.focus();
    };
  }, []);

  async function refreshProjects() {
    const items = await listProjects();
    if (mounted.current) setProjects(items);
  }

  async function perform(name: string, action: () => Promise<void>) {
    if (disabled || inProgress.current) return;
    inProgress.current = true; setPending(name); setError(""); setMessage("");
    try { await action(); }
    catch (reason) {
      if (mounted.current) setError(reason instanceof ProjectArchiveError ? reason.code : reason instanceof DOMException && reason.name === "QuotaExceededError" ? "quota" : "storage");
    } finally {
      inProgress.current = false;
      if (mounted.current) { setPending(null); setLoading(false); }
    }
  }

  function open(id: string) {
    void perform(`open:${id}`, async () => {
      const project = await loadProject(id);
      if (!project) throw new Error("project-not-found");
      await setActiveProject(project.id);
      if (mounted.current) { onOpen(project); onClose(); }
    });
  }

  function copy(item: ProjectSummary) {
    void perform(`copy:${item.id}`, async () => {
      await duplicateProject(item.id, `${item.name} ${fa ? "(کپی)" : "(copy)"}`);
      await refreshProjects();
      if (mounted.current) setMessage(fa ? "یک نسخهٔ مستقل از پروژه ساخته شد." : "An independent copy of the project was created.");
    });
  }

  function remove(item: ProjectSummary) {
    if (item.id === currentId || busy) return;
    if (!window.confirm(fa ? `پروژهٔ «${item.name}» و رسانه‌های ذخیره‌شدهٔ آن از این مرورگر حذف شوند؟ این کار قابل واگرد نیست.` : `Delete “${item.name}” and its saved media from this browser? This cannot be undone.`)) return;
    void perform(`delete:${item.id}`, async () => {
      await deleteProject(item.id);
      await refreshProjects();
      if (mounted.current) setMessage(fa ? "پروژه حذف شد." : "Project deleted.");
    });
  }

  function backup(item: ProjectSummary) {
    void perform(`backup:${item.id}`, async () => {
      const project = await loadProject(item.id);
      if (!project) throw new Error("project-not-found");
      const blob = await createProjectArchive(project);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${project.name.replace(/[^\p{L}\p{N}_ -]/gu, "").trim() || "namacut-project"}.namacut`;
      document.body.appendChild(link); link.click(); link.remove();
      // Keep the URL alive long enough for browsers to start large downloads.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (mounted.current) setMessage(fa ? "دانلود پشتیبان شامل رسانه‌ها آغاز شد. فایل را در جای امن نگه دار." : "Backup download started, including your media. Keep the file somewhere safe.");
    });
  }

  function restore(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;
    if (file.size > MAX_ARCHIVE_BYTES) { setError("archive-too-large"); return; }
    void perform("restore", async () => {
      const project = await restoreProjectArchive(file);
      await saveProject(project);
      await setActiveProject(project.id);
      if (mounted.current) { onOpen(project); onClose(); }
    });
  }

  function errorText() {
    if (error === "archive-too-large") return fa ? "حجم پشتیبان بیش از حد مجاز است؛ رسانه‌های هر پروژه باید زیر ۵۰۰ مگابایت باشند." : "This backup is too large. Project media must be under 500 MB.";
    if (error === "unsupported-archive") return fa ? "این فایل، پشتیبان پشتیبانی‌شدهٔ نماکات نیست." : "This is not a supported NamaCut project backup.";
    if (error === "archive-corrupt" || error === "invalid-project") return fa ? "فایل پشتیبان ناقص یا خراب است. هیچ پروژهٔ موجودی جایگزین نشد." : "The backup is incomplete or damaged. No existing project was replaced.";
    if (error === "crypto-unavailable") return fa ? "برای پشتیبان‌گیری، نماکات را در یک اتصال امن HTTPS یا localhost باز کن." : "Open NamaCut over HTTPS or localhost to create or restore backups.";
    if (error === "quota") return fa ? "فضای ذخیرهٔ مرورگر کافی نیست. ابتدا پشتیبان بگیر و سپس پروژه‌های غیرضروری را حذف کن." : "Browser storage is full. Back up your work, then remove projects you no longer need.";
    return fa ? "دسترسی به پروژه ممکن نشد. فضای مرورگر و بازنبودن نسخهٔ قدیمی نماکات در زبانه‌های دیگر را بررسی و دوباره تلاش کن." : "Could not access the project. Check browser storage and close older NamaCut tabs, then retry.";
  }

  return <dialog className="project-library" ref={dialogRef} aria-labelledby="project-library-title" aria-describedby="project-library-description" aria-busy={busy || loading} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }} onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="project-library-inner">
      <header className="project-library-header"><div><span className="project-library-eyebrow">NAMACUT / {fa ? "روی این دستگاه" : "ON THIS DEVICE"}</span><h2 id="project-library-title">{fa ? "پروژه‌های من" : "My projects"}</h2></div><button className="editor-button project-library-close" onClick={onClose} disabled={busy} aria-label={fa ? "بستن فهرست پروژه‌ها" : "Close project library"}>×</button></header>
      <p id="project-library-description" className="project-library-description">{fa ? "هر پروژه جداگانه ذخیره می‌شود. برای انتقال به دستگاه دیگر یا نگهداری نسخهٔ مستقل، فایل پشتیبان بگیر." : "Projects are saved separately in this browser. Download a backup to transfer your work or keep an independent copy."}</p>
      <div className="project-library-toolbar"><button className="editor-button editor-primary" disabled={busy || loading} onClick={() => { onNew(); onClose(); }}><EditorIcon name="plus"/>{fa ? "پروژهٔ تازه" : "New project"}</button><button className="editor-button" disabled={busy} onClick={() => uploadRef.current?.click()}><EditorIcon name="upload"/>{fa ? "بازیابی پشتیبان" : "Restore backup"}</button><input ref={uploadRef} type="file" accept=".namacut,application/x-namacut-project" hidden onChange={restore}/><button className="editor-button project-library-refresh" disabled={busy || loading} onClick={() => { setLoading(true); void perform("refresh", refreshProjects); }}>{fa ? "تازه‌سازی" : "Refresh"}</button></div>
      {(busy || loading) && <div className="project-library-status" role="status">{pending?.startsWith("backup:") ? (fa ? "در حال ساخت پشتیبان همراه رسانه‌ها…" : "Preparing backup with media…") : pending === "restore" ? (fa ? "در حال بررسی و بازیابی پشتیبان…" : "Checking and restoring backup…") : (fa ? "کمی صبر کن…" : "Please wait…")}</div>}
      {error && <div className="project-library-error" role="alert">{errorText()}</div>}
      {message && <div className="project-library-status" role="status">{message}</div>}
      {!loading && !projects.length && !error && <div className="project-library-empty"><EditorIcon name="film"/><h3>{fa ? "هنوز پروژه‌ای ذخیره نشده" : "No saved projects yet"}</h3><p>{fa ? "پروژهٔ تازه بساز یا یک فایل پشتیبان نماکات را بازیابی کن." : "Create a project or restore a NamaCut backup."}</p></div>}
      <ul className="project-library-list">{projects.map((item) => <li key={item.id} className={`project-library-item ${item.id === currentId ? "is-current" : ""}`}><div className="project-library-item-title"><span className="project-library-item-icon"><EditorIcon name="film"/></span><div><h3>{item.name || (fa ? "پروژهٔ بی‌نام" : "Untitled project")}</h3><p><span>{item.clipCount.toLocaleString(fa ? "fa-IR" : "en-US")} {fa ? "کلیپ" : "clips"}</span><span dir="ltr">{formatTime(item.duration)}</span><span dir="ltr">{bytesLabel(item.mediaBytes, fa)}</span></p></div>{item.id === currentId && <span className="project-library-badge">{fa ? "بازشده" : "Open"}</span>}</div><div className="project-library-item-footer"><time dateTime={new Date(item.updatedAt).toISOString()}>{new Intl.DateTimeFormat(fa ? "fa-IR" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(item.updatedAt)}</time><div><button className="editor-button" disabled={busy || item.id === currentId} onClick={() => open(item.id)}>{fa ? "بازکردن" : "Open project"}</button><button className="editor-button" disabled={busy} onClick={() => copy(item)}>{fa ? "ساخت کپی" : "Duplicate"}</button><button className="editor-button" disabled={busy} onClick={() => backup(item)}><EditorIcon name="download"/>{fa ? "پشتیبان" : "Backup"}</button><button className="editor-button project-library-delete" disabled={busy || item.id === currentId} title={item.id === currentId ? (fa ? "برای حذف، ابتدا پروژهٔ دیگری را باز کن" : "Open another project before deleting this one") : undefined} aria-label={fa ? `حذف پروژهٔ ${item.name}` : `Delete project ${item.name}`} onClick={() => remove(item)}><EditorIcon name="trash"/></button></div></div></li>)}</ul>
      <footer className="project-library-footer">{fa ? "پشتیبان .namacut شامل فایل‌های رسانه است و رمزگذاری نشده. پاک‌کردن داده‌های مرورگر، نسخه‌های محلی را حذف می‌کند." : ".namacut backups include source media and are not encrypted. Clearing browser data removes local copies."}</footer>
    </div>
  </dialog>;
}
