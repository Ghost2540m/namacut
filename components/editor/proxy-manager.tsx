"use client";

import { useEffect, useRef, useState } from "react";
import type { EditorProject } from "@/lib/editor/model";
import { generatePreviewProxy } from "@/lib/editor/proxies";
import { deleteProjectProxies, listProjectProxies, proxyMatches, type PreviewProxy } from "@/lib/editor/proxy-storage";
import "./advanced-tools.css";

export function ProxyManager({ project, fa, disabled, quality, onQualityChange, onBusyChange, onAvailable }: { project: EditorProject; fa: boolean; disabled: boolean; quality: "original" | "proxy"; onQualityChange: (value: "original" | "proxy") => void; onBusyChange: (value: boolean) => void; onAvailable: (proxies: PreviewProxy[]) => void }) {
  const [items, setItems] = useState<PreviewProxy[]>([]), [pending, setPending] = useState(false), [clearing, setClearing] = useState(false), [progress, setProgress] = useState(0), [message, setMessage] = useState("");
  const abort = useRef<AbortController | null>(null), mounted = useRef(false), busy = useRef(false);
  const assets = project.assets;
  const latest = useRef({ projectId: project.id, assets, onAvailable, onQualityChange, onBusyChange });
  useEffect(() => { latest.current = { projectId: project.id, assets, onAvailable, onQualityChange, onBusyChange }; }, [project.id, assets, onAvailable, onQualityChange, onBusyChange]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; abort.current?.abort(); if (busy.current) latest.current.onBusyChange(false); }; }, []);
  useEffect(() => {
    let current = true;
    void listProjectProxies(project.id).then((values) => {
      const valid = values.filter((proxy) => assets.some((asset) => proxyMatches(proxy, asset)));
      if (current) { setItems(valid); latest.current.onAvailable(valid); }
    }).catch(() => { if (current) { setItems([]); latest.current.onAvailable([]); } });
    return () => { current = false; abort.current?.abort(); };
  }, [project.id, assets]);
  async function generate() {
    if (disabled || busy.current) return;
    const videos = assets.filter((asset) => asset.kind !== "audio" && !items.some((item) => proxyMatches(item, asset)));
    if (!videos.length) return;
    const controller = new AbortController(); abort.current = controller; busy.current = true;
    const current = () => mounted.current && latest.current.projectId === project.id && abort.current === controller;
    setPending(true); setClearing(false); setProgress(0); setMessage(""); onBusyChange(true);
    try {
      for (let index = 0; index < videos.length; index++) {
        await generatePreviewProxy(project.id, videos[index], controller.signal, (value) => { if (current()) setProgress((index + value) / videos.length); });
        if (controller.signal.aborted) throw controller.signal.reason;
        const values = await listProjectProxies(project.id);
        if (current()) { const valid = values.filter((proxy) => latest.current.assets.some((asset) => proxyMatches(proxy, asset))); setItems(valid); latest.current.onAvailable(valid); }
      }
      if (current() && !controller.signal.aborted) { setProgress(1); latest.current.onQualityChange("proxy"); setMessage(fa ? "نسخه‌های سبک آماده‌اند؛ فایل اصلی و خروجی نهایی تغییری نکردند." : "Lightweight previews are ready. Original files and final export sources are unchanged."); }
    } catch { if (current()) setMessage(controller.signal.aborted ? (fa ? "ساخت پیش‌نمایش لغو شد؛ موارد کامل‌شده حفظ شدند." : "Preview generation cancelled. Completed proxies are kept.") : (fa ? "نسخهٔ سبک ساخته نشد؛ مرورگر، فرمت و فضای ذخیره را بررسی کن. فایل اصلی حفظ شد." : "Could not create a proxy. Check browser, format and storage. The original is intact.")); }
    finally { if (abort.current === controller) { abort.current = null; busy.current = false; if (mounted.current) { setPending(false); latest.current.onBusyChange(false); } } }
  }
  async function clearCache() {
    if (disabled || busy.current) return;
    const controller = new AbortController(); abort.current = controller; busy.current = true;
    setPending(true); setClearing(true); setMessage(""); onBusyChange(true);
    try {
      await deleteProjectProxies(project.id);
      if (mounted.current && latest.current.projectId === project.id && !controller.signal.aborted) { setItems([]); latest.current.onAvailable([]); setMessage(fa ? "کش حذف شد؛ رسانه‌های اصلی حفظ شدند." : "Proxy cache removed. Original media is intact."); }
    } catch { if (mounted.current && latest.current.projectId === project.id) setMessage(fa ? "حذف کش ممکن نشد." : "Could not remove proxy cache."); }
    finally { if (abort.current === controller) { abort.current = null; busy.current = false; if (mounted.current) { setPending(false); latest.current.onBusyChange(false); } } }
  }
  return <details className="advanced-tools editor-proxy-manager"><summary>{fa ? "پیش‌نمایش سبک" : "Lightweight preview"}<span dir="ltr">{items.length} / {assets.filter((asset) => asset.kind !== "audio").length}</span></summary><div className="advanced-content"><p>{fa ? "برای ویدیوهای سنگین نسخهٔ 240p بساز. پردازش محلی و تقریباً هم‌زمان با طول فایل است؛ زبانه را باز نگه دار. خروجی همیشه از منابع اصلی ساخته می‌شود. فایل‌های سبک کش جدا و حذف‌پذیرند و وارد پشتیبان نمی‌شوند." : "Create 240p previews for heavy video. Generation stays local and runs in real time; keep this tab visible. Exports always use original sources. Proxies are a separate removable cache and are not included in backups."}</p><div className="advanced-row"><label>{fa ? "کیفیت پیش‌نمایش" : "Preview quality"}<select aria-label={fa ? "کیفیت پیش‌نمایش" : "Preview quality"} value={quality} disabled={disabled || pending} onChange={(event) => onQualityChange(event.target.value as "original" | "proxy")}><option value="original">{fa ? "فایل اصلی" : "Original source"}</option><option value="proxy">{fa ? "سبک؛ در نبود کش از اصل" : "Lightweight; original if unavailable"}</option></select></label><button className="editor-button" disabled={disabled || pending || !assets.some((asset) => asset.kind !== "audio" && !items.some((item) => proxyMatches(item, asset)))} onClick={() => void generate()}>{fa ? "ساخت پیش‌نمایش‌های باقی‌مانده" : "Generate missing previews"}</button><button className="editor-button" disabled={disabled || pending || !items.length} onClick={() => void clearCache()}>{fa ? "حذف کش پیش‌نمایش" : "Clear preview cache"}</button></div>{pending && !clearing && <div className="advanced-row" role="status"><progress value={progress} max={1}/><span>{Math.round(progress * 100)}%</span><button className="editor-button" onClick={() => abort.current?.abort()}>{fa ? "لغو ساخت پیش‌نمایش" : "Cancel preview generation"}</button></div>}<p>{fa ? "حجم کش" : "Cache size"}: {(items.reduce((sum, item) => sum + item.blob.size, 0) / 1024 / 1024).toFixed(1)} MB</p>{message && <p role="status">{message}</p>}</div></details>;
}
