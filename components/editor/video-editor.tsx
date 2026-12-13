"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useLocale } from "@/components/locale-provider";
import { clipAtTime, clipDuration, clipStartTime, clipTimeAtSource, createProject, formatTime, MAX_PROJECT_BYTES, MIN_CLIP_DURATION, moveClip, playbackRateAtClipTime, sourceAtClipTime, splitClip, timelineDuration, type EditorProject, type TimelineClip } from "@/lib/editor/model";
import { loadProject, saveProject, setActiveProject } from "@/lib/editor/storage";
import { readMedia } from "@/lib/editor/media";
import { exportTimeline, ExportVideoError, getSupportedExportFormats, type ExportFormat } from "@/lib/editor/export-video";
import { drawStyledFrame } from "@/lib/editor/appearance";
import { drawBranding, frameDimensions, loadBrandImage } from "@/lib/editor/framing";
import { drawSubtitles } from "@/lib/editor/subtitles";
import { getPreviewClipGain, prepareVoiceAnalysis } from "@/lib/editor/audio-analysis";
import { AudioControls } from "./audio-controls";
import { Waveform } from "./waveform";
import { FrameControls } from "./frame-controls";
import { InteractiveTimeline } from "./interactive-timeline";
import { SubtitleEditor } from "./subtitle-editor";
import { ProjectTemplates } from "./project-templates";
import { StorageManager } from "./storage-manager";
import { createOverlayPreview, type OverlayPreview } from "@/lib/editor/overlay-preview";
import { ClipAppearanceControls } from "./clip-appearance";
import { ProjectLibrary } from "./project-library";
import { CloudProjects } from "./cloud-projects";
import { SecondaryTracks } from "./secondary-tracks";
import { EditorIcon } from "./editor-icons";
import { AutomaticSubtitles } from "./automatic-subtitles";
import { VoiceRecorder } from "./voice-recorder";
import { VersionHistory } from "./version-history";
import { ProxyManager } from "./proxy-manager";
import { TransitionControls } from "./transition-controls";
import { ExportQueue } from "./export-queue";
import { AnalysisTools } from "./analysis-tools";
import { MotionControls } from "./motion-controls";
import { SpeedControls } from "./speed-controls";
import { createTransitionPreview, type TransitionPreview } from "@/lib/editor/transitions-preview";
import { getTransitionBaseGain } from "@/lib/editor/transitions";
import type { PreviewProxy } from "@/lib/editor/proxy-storage";
import "./editor.css";
import "./advanced-tools.css";

export function VideoEditor({ localOnly }: { localOnly: boolean }) {
  const { locale, toggleLocale } = useLocale();
  const fa = locale === "fa";
  const [project, setProject] = useState<EditorProject | null>(null);
  const [history, setHistory] = useState<EditorProject[]>([]);
  const [future, setFuture] = useState<EditorProject[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [importing, setImporting] = useState(false);
  const [saveState, setSaveState] = useState<"loading" | "dirty" | "saved" | "error">("loading");
  const [notice, setNotice] = useState("");
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [autosaveEnabled, setAutosaveEnabled] = useState(false);
  const [zoom, setZoom] = useState(36);
  const [resolution, setResolution] = useState("720");
  const [exportFormat, setExportFormat] = useState<ExportFormat>("webm");
  const [supportedFormats, setSupportedFormats] = useState<ExportFormat[]>([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [safeGuides, setSafeGuides] = useState(false);
  const brandImage = useRef<HTMLImageElement | null>(null);
  const [switchingProject, setSwitchingProject] = useState(false);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [transcriptionBusy, setTranscriptionBusy] = useState(false);
  const [proxyBusy, setProxyBusy] = useState(false);
  const [versionBusy, setVersionBusy] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [motionBusy, setMotionBusy] = useState(false);
  const [previewQuality, setPreviewQuality] = useState<"original" | "proxy">("original");
  const [previewProxies, setPreviewProxies] = useState<PreviewProxy[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayPreview = useRef<OverlayPreview | null>(null);
  const transitionPreview = useRef<TransitionPreview | null>(null);
  const exportAbort = useRef<AbortController | null>(null);
  const exportUrl = useRef<string | null>(null);
  const latestSnapshot = useRef<EditorProject | null>(null);
  const freezeClock = useRef({ clipId: "", from: 0, startedAt: 0 });
  const audition = useRef<{ end: number } | null>(null);
  const total = timelineDuration(project?.clips || []);
  const active = clipAtTime(project?.clips || [], Math.min(playhead, total));
  const activeAsset = project?.assets.find((asset) => asset.id === active?.clip.assetId);
  const selected = project?.clips.find((clip) => clip.id === selectedId) || active?.clip;
  const selectedAsset = project?.assets.find((asset) => asset.id === selected?.assetId);
  const projectAssets = project?.assets;
  const projectOverlays = project?.overlays;
  const projectClips = project?.clips;
  const previewAssets = useMemo(() => previewQuality === "proxy" ? projectAssets?.map((asset) => {
    const proxy = previewProxies.find((item) => item.projectId === project?.id && item.assetId === asset.id);
    return proxy ? { ...asset, blob: proxy.blob } : asset;
  }) : projectAssets, [previewQuality, projectAssets, previewProxies, project?.id]);
  const activePreviewBlob = previewAssets?.find((asset) => asset.id === active?.clip.assetId)?.blob;
  const logoDataUrl = project?.branding?.logoDataUrl;
  const busy = importing || exportProgress !== null || restoreFailed || switchingProject || voiceBusy || transcriptionBusy || proxyBusy || versionBusy || queueBusy || analysisBusy || motionBusy;
  const firstAsset = project?.assets.find((asset) => asset.id === project.clips[0]?.assetId);
  const { width: previewWidth, height: previewHeight } = frameDimensions(project?.frame, firstAsset);
  const initializeProject = useEffectEvent((saved: EditorProject | null) => saved || createProject(fa ? "پروژهٔ بی‌نام" : "Untitled project"));

  useEffect(() => {
    let mounted = true;
    void loadProject().then(async (saved) => {
      if (!mounted) return;
      const restored = initializeProject(saved);
      await saveProject(restored);
      if (!mounted) return;
      await setActiveProject(restored.id);
      if (mounted) { setProject(restored); setSaveState("saved"); setAutosaveEnabled(true); setSupportedFormats(getSupportedExportFormats()); }
    }).catch(() => {
      if (mounted) { setProject(createProject()); setSaveState("error"); setRestoreFailed(true); }
    });
    return () => {
      mounted = false;
      exportAbort.current?.abort();
      if (exportUrl.current) URL.revokeObjectURL(exportUrl.current);
      // Next.js navigation does not fire beforeunload. Flush the last snapshot.
      if (latestSnapshot.current) void saveProject(latestSnapshot.current).catch(() => {});
    };
  }, []);

  function currentPreviewTime() {
    const video = videoRef.current;
    if (!active || !video || video.readyState < 2) return Math.min(playhead, total);
    if (!active.clip.playback?.freeze) return active.start + clipTimeAtSource(active.clip, video.currentTime);
    const clock = freezeClock.current;
    const time = playing && clock.clipId === active.clip.id ? clock.from + (performance.now() - clock.startedAt) / 1000 : playhead;
    return Math.max(active.start, Math.min(active.end, time));
  }

  function paintPreview() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ready = video && active && video.readyState >= 2;
    const time = currentPreviewTime();
    // Secondary audio must stop even after the last base video is removed.
    overlayPreview.current?.sync(time, playing && Boolean(ready));
    transitionPreview.current?.sync(time, playing && Boolean(ready));
    if (!video || !canvas || !active || video.readyState < 2) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    if (project) video.volume = getPreviewClipGain(project, active.clip, video.currentTime, time) * getTransitionBaseGain(project.clips, time);
    video.playbackRate = playbackRateAtClipTime(active.clip, time - active.start);
    drawStyledFrame(context, video, showOriginal ? { ...active.clip, appearance: undefined, framing: undefined, motion: undefined } : active.clip, canvas.width, canvas.height, video.currentTime, showOriginal ? { fit: "contain" } : project?.frame, time - active.start);
    if (!showOriginal) {
      transitionPreview.current?.draw(context, time, canvas.width, canvas.height, project?.frame);
      overlayPreview.current?.draw(context, time, canvas.width, canvas.height);
      drawBranding(context, brandImage.current, project?.branding, canvas.width, canvas.height, time);
      drawSubtitles(context, project?.captions || [], project?.subtitleStyle, time, canvas.width, canvas.height);
    }
  }
  const repaint = useEffectEvent(paintPreview);
  const overlayError = useEffectEvent((name: string) => { setPlaying(false); setNotice(`${fa ? "پخش لایه ممکن نشد: " : "Could not play layer: "}${name}`); });
  useEffect(() => {
    if (!previewAssets) return;
    const controller = createOverlayPreview(previewAssets, projectOverlays || [], (name) => overlayError(name), () => repaint(), projectClips || []);
    overlayPreview.current = controller;
    repaint();
    return () => { controller.dispose(); if (overlayPreview.current === controller) overlayPreview.current = null; };
  }, [previewAssets, projectOverlays, projectClips]);
  useEffect(() => {
    if (!previewAssets || !projectClips) return;
    const controller = createTransitionPreview(previewAssets, projectClips, (name) => overlayError(name), () => repaint(), projectOverlays || []);
    transitionPreview.current = controller;
    repaint();
    return () => { controller.dispose(); if (transitionPreview.current === controller) transitionPreview.current = null; };
  }, [previewAssets, projectClips, projectOverlays]);
  useEffect(() => { repaint(); }, [active?.clip, playing, previewWidth, previewHeight, project?.frame, project?.captions, project?.subtitleStyle, project?.branding, showOriginal]);
  useEffect(() => { if (!playing) repaint(); }, [playhead, playing]);
  useEffect(() => {
    const abort = new AbortController();
    brandImage.current = null;
    void loadBrandImage(logoDataUrl ? { logoDataUrl } : undefined, abort.signal).then((image) => { if (!abort.signal.aborted) { brandImage.current = image; repaint(); } }).catch(() => {});
    return () => abort.abort();
  }, [logoDataUrl]);
  useEffect(() => {
    if (!projectAssets || !projectClips) return;
    const abort = new AbortController();
    void prepareVoiceAnalysis(projectAssets, projectClips, projectOverlays || [], abort.signal).then(() => { if (!abort.signal.aborted) repaint(); }).catch(() => {});
    return () => abort.abort();
  }, [projectAssets, projectClips, projectOverlays]);
  useEffect(() => {
    const reset = () => setShowOriginal(false);
    window.addEventListener("blur", reset); document.addEventListener("visibilitychange", reset);
    return () => { window.removeEventListener("blur", reset); document.removeEventListener("visibilitychange", reset); };
  }, []);

  useEffect(() => {
    latestSnapshot.current = autosaveEnabled ? project : null;
  }, [project, autosaveEnabled]);

  useEffect(() => {
    if (!project || !autosaveEnabled) return;
    let current = true;
    const timer = setTimeout(() => {
      void saveProject(project).then(() => { if (current) setSaveState("saved"); }).catch(() => { if (current) setSaveState("error"); });
    }, 650);
    return () => { current = false; clearTimeout(timer); };
  }, [project, autosaveEnabled]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (saveState !== "saved" || exportAbort.current || busy) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saveState, busy]);

  const initializePreview = useEffectEvent(() => {
    const video = videoRef.current;
    if (!video || !active) return;
    video.currentTime = active.sourceTime;
    video.playbackRate = playbackRateAtClipTime(active.clip, playhead - active.start);
    freezeClock.current = { clipId: active.clip.id, from: playhead, startedAt: performance.now() };
    if (project) video.volume = getPreviewClipGain(project, active.clip, active.sourceTime, playhead) * getTransitionBaseGain(project.clips, playhead);
    if (playing && !active.clip.playback?.freeze) void video.play().catch(() => { setPlaying(false); setNotice(fa ? "پخش ویدیو ممکن نشد؛ فرمت فایل را بررسی کن." : "This video could not play. Check its format."); });
    else video.pause();
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activePreviewBlob) return;
    const url = URL.createObjectURL(activePreviewBlob);
    video.addEventListener("loadedmetadata", initializePreview);
    video.src = url;
    return () => { video.pause(); video.removeEventListener("loadedmetadata", initializePreview); video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); };
  }, [activePreviewBlob, active?.clip.id]);

  const updatePlaying = useEffectEvent(() => {
    const video = videoRef.current;
    if (!video) return;
    if (playing && active?.clip.playback?.freeze) { freezeClock.current = { clipId: active.clip.id, from: playhead, startedAt: performance.now() }; video.pause(); }
    else if (playing) void video.play().catch(() => { /* A new source may still be loading; metadata retries playback. */ });
    else video.pause();
  });
  useEffect(() => { updatePlaying(); }, [playing, active?.clip.id, active?.clip.playback]);

  useEffect(() => { if (videoRef.current && active && project) videoRef.current.volume = getPreviewClipGain(project, active.clip, videoRef.current.currentTime, playhead) * getTransitionBaseGain(project.clips, playhead); }, [active, project, playhead]);

  function commit(next: EditorProject) {
    if (!project || busy) return;
    setHistory((past) => [...past.slice(-29), project]);
    setFuture([]);
    setProject({ ...next, updatedAt: Date.now() });
    setSaveState("dirty");
  }

  function seek(time: number) {
    audition.current = null;
    const bounded = Math.max(0, Math.min(total, time));
    const next = clipAtTime(project?.clips || [], bounded);
    if (next?.clip.playback?.freeze) freezeClock.current = { clipId: next.clip.id, from: bounded, startedAt: performance.now() };
    if (next?.clip.id === active?.clip.id && videoRef.current && videoRef.current.readyState >= 1) videoRef.current.currentTime = next!.sourceTime;
    setPlayhead(bounded);
  }

  function applyProjectEdit(next: EditorProject, time = 0, nextSelectedId?: string) {
    if (busy) return;
    audition.current = null; setPlaying(false);
    commit(next);
    const bounded = Math.max(0, Math.min(timelineDuration(next.clips), time)), nextActive = clipAtTime(next.clips, bounded);
    setPlayhead(bounded);
    if (nextSelectedId) setSelectedId(nextSelectedId);
    if (nextActive?.clip.id === active?.clip.id && videoRef.current && videoRef.current.readyState >= 1) videoRef.current.currentTime = nextActive!.sourceTime;
  }

  function previewRange(start: number, end: number) {
    if (busy || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    seek(start); audition.current = { end: Math.min(total, end) }; setPlaying(true);
  }

  function undo() {
    if (!project || !history.length || busy) return;
    setPlaying(false);
    setFuture((next) => [project, ...next]);
    setProject(history[history.length - 1]);
    setHistory((past) => past.slice(0, -1));
    setSaveState("dirty"); setPlayhead(0);
    if (videoRef.current && history[history.length - 1].clips[0]) videoRef.current.currentTime = sourceAtClipTime(history[history.length - 1].clips[0], 0);
  }

  function redo() {
    if (!project || !future.length || busy) return;
    setPlaying(false);
    setHistory((past) => [...past, project]); setProject(future[0]); setFuture((next) => next.slice(1));
    setSaveState("dirty"); setPlayhead(0);
    if (videoRef.current && future[0].clips[0]) videoRef.current.currentTime = sourceAtClipTime(future[0].clips[0], 0);
  }

  async function importFiles(files: FileList | File[] | null) {
    if (!files?.length || !project || busy) return;
    const chosen = Array.from(files);
    if (project.assets.reduce((sum, asset) => sum + asset.blob.size, 0) + chosen.reduce((sum, file) => sum + file.size, 0) > MAX_PROJECT_BYTES) {
      setNotice(fa ? "حجم کل فایل‌های این پروژه باید کمتر از ۵۰۰ مگابایت باشد." : "Keep total project media under 500 MB."); return;
    }
    setImporting(true); setPlaying(false); setNotice("");
    const assets = [];
    const failed: string[] = [];
    for (const file of chosen) {
      try { assets.push(await readMedia(file)); } catch { failed.push(file.name); }
    }
    if (assets.length) {
      const clips = assets.filter((asset) => asset.kind !== "audio").map((asset, index) => ({ id: crypto.randomUUID(), assetId: asset.id, name: asset.name, inPoint: 0, outPoint: asset.duration, volume: 1, appearance: project.templateAppearance ? { ...project.templateAppearance, title: !project.clips.length && index === 0 ? project.templateAppearance.title : "" } : undefined }));
      const audioLayers = assets.filter((asset) => asset.kind === "audio").slice(0, 12 - (project.overlays?.length || 0)).map((asset) => ({ id: crypto.randomUUID(), assetId: asset.id, name: asset.name, start: playhead, inPoint: 0, outPoint: asset.duration, volume: 1 }));
      // Import owns this update; editing is disabled until all files finish probing.
      setHistory((past) => [...past.slice(-29), project]); setFuture([]);
      setProject({ ...project, assets: [...project.assets, ...assets], clips: [...project.clips, ...clips], overlays: [...(project.overlays || []), ...audioLayers], updatedAt: Date.now() });
      setSaveState("dirty"); if (clips[0]) setSelectedId(clips[0].id);
    }
    if (failed.length) setNotice(`${fa ? "این فایل‌ها قابل خواندن نبودند؛ فایل MP4 یا WebM قابل پخش انتخاب کن: " : "Could not read these files. Choose a playable MP4 or WebM: "}${failed.join(", ")}`);
    setImporting(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  function togglePlay() {
    if (!active || busy) return;
    audition.current = null;
    if (!playing && playhead >= total - 0.04) seek(0);
    setPlaying(!playing);
  }

  function previewTime() {
    const video = videoRef.current;
    if (!video || !active || !playing || video.readyState < 2 || video.seeking) return;
    const time = currentPreviewTime();
    if (audition.current && time >= audition.current.end) { const end = audition.current.end; seek(end); setPlaying(false); video.pause(); return; }
    if (time >= active.end - .015 || !active.clip.playback?.freeze && video.ended) {
      const nextTime = active.start + clipDuration(active.clip);
      if (active.index + 1 < (project?.clips.length || 0)) setPlayhead(nextTime + 0.00001);
      else { setPlayhead(total); setPlaying(false); video.pause(); }
    } else setPlayhead(time);
  }

  const syncPreview = useEffectEvent(() => { previewTime(); paintPreview(); });
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    function tick() { syncPreview(); frame = requestAnimationFrame(tick); }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, active?.clip.id]);

  function split() {
    if (!project || !active || busy) return;
    const at = videoRef.current?.readyState ? videoRef.current.currentTime : active.sourceTime;
    const clips = splitClip(project.clips, active.clip.id, at, crypto.randomUUID());
    if (clips === project.clips) { setNotice(fa ? "نشانگر را دست‌کم یک‌دهم ثانیه از لبه‌های کلیپ فاصله بده." : "Place the playhead at least 0.1 seconds from either clip edge."); return; }
    setPlaying(false); commit({ ...project, clips }); setSelectedId(active.clip.id); setNotice("");
  }

  function deleteSelected() {
    if (!project || !selected || busy) return;
    setPlaying(false); commit({ ...project, clips: project.clips.filter((clip) => clip.id !== selected.id) }); setSelectedId(""); seek(0);
  }

  function patchSelected(patch: Partial<TimelineClip>) {
    if (!project || !selected || !selectedAsset || busy) return;
    const clip = { ...selected, ...patch };
    if (!Number.isFinite(clip.inPoint) || !Number.isFinite(clip.outPoint) || clip.inPoint < 0 || clip.outPoint > selectedAsset.duration || clip.outPoint <= clip.inPoint || clipDuration(clip) < MIN_CLIP_DURATION - 0.00001 || clip.playback?.freeze && (clip.playback.freeze.at < clip.inPoint || clip.playback.freeze.at >= clip.outPoint)) return;
    const nextClips = project.clips.map((item) => item.id === clip.id ? clip : item);
    setPlaying(false); commit({ ...project, clips: nextClips });
    const start = clipStartTime(nextClips, project.clips.indexOf(selected));
    setPlayhead(start);
    const nextActive = clipAtTime(nextClips, start);
    if (videoRef.current && videoRef.current.readyState >= 1 && nextActive?.clip.id === active?.clip.id) videoRef.current.currentTime = nextActive!.sourceTime;
  }

  const keyboard = useEffectEvent((event: KeyboardEvent) => {
    if (libraryOpen || cloudOpen) return;
    if (event.target instanceof HTMLElement && (event.target.matches("input,textarea,select,button,a") || event.target.isContentEditable)) return;
    if (event.code === "Space") { event.preventDefault(); togglePlay(); }
    if (event.key.toLowerCase() === "s" && !event.ctrlKey && !event.metaKey) { event.preventDefault(); split(); }
    if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); deleteSelected(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
  });
  useEffect(() => { window.addEventListener("keydown", keyboard); return () => window.removeEventListener("keydown", keyboard); }, []);

  async function renderExport() {
    if (!project?.clips.length || busy) return;
    setPlaying(false); setNotice(""); setExportProgress(0);
    const abort = new AbortController(); exportAbort.current = abort;
    try {
      const first = project.assets.find((asset) => asset.id === project.clips[0].assetId)!;
      const { width, height } = frameDimensions(project.frame, first, Number(resolution));
      const blob = await exportTimeline({ clips: project.clips, assets: project.assets, overlays: project.overlays, format: exportFormat, width, height, frame: project.frame, captions: project.captions, subtitleStyle: project.subtitleStyle, branding: project.branding, signal: abort.signal, onProgress: setExportProgress });
      if (exportUrl.current) URL.revokeObjectURL(exportUrl.current);
      const url = URL.createObjectURL(blob); exportUrl.current = url;
      const link = document.createElement("a"); link.href = url; link.download = `${project.name.replace(/[^\p{L}\p{N}_ -]/gu, "").trim() || "namacut"}.${exportFormat}`; link.click();
      const compatibility = exportFormat === "mp4" && /opus/i.test(blob.type) ? (fa ? " صدای این MP4 از نوع Opus است و ممکن است در بعضی پخش‌کننده‌ها پشتیبانی نشود." : " This MP4 uses Opus audio; some players may not support it.") : "";
      setNotice((fa ? `خروجی ${exportFormat.toUpperCase()} آماده شد و دانلود آن آغاز شد.` : `Your ${exportFormat.toUpperCase()} export is ready. Download started.`) + compatibility);
    } catch (error) {
      if (abort.signal.aborted) setNotice(fa ? "خروجی گرفتن لغو شد؛ پروژه تغییری نکرد." : "Export cancelled. Your project is intact.");
      else if (error instanceof ExportVideoError && error.code === "unsupported-browser") setNotice(fa ? "مرورگر از خروجی ویدیو پشتیبانی نمی‌کند؛ نسخهٔ به‌روز Chrome یا Edge را امتحان کن." : "Video export is unavailable here. Try a current Chrome or Edge browser.");
      else if (error instanceof ExportVideoError && error.code === "unsupported-format") setNotice(fa ? "این قالب در مرورگر فعلی قابل تولید نیست؛ قالب دیگر یا Chrome به‌روز را امتحان کن." : "This format is not supported here. Choose another format or a current Chrome browser.");
      else if (error instanceof ExportVideoError && error.code === "export-tab-hidden") setNotice(fa ? "خروجی متوقف شد؛ هنگام خروجی گرفتن، این زبانه را باز و فعال نگه دار." : "Export stopped. Keep this tab visible while exporting.");
      else setNotice(fa ? "خروجی ساخته نشد. پخش فایل‌ها و مجوز صدای مرورگر را بررسی کن و دوباره تلاش کن." : "Export failed. Check that your files play and browser audio is allowed, then retry.");
    } finally { exportAbort.current = null; setExportProgress(null); }
  }

  async function saveNow() {
    if (!project || !autosaveEnabled) return;
    try {
      await saveProject(project);
      if (latestSnapshot.current === project) await setActiveProject(project.id);
      if (latestSnapshot.current === project) { setSaveState("saved"); setNotice(fa ? "پروژه و فایل‌ها در همین مرورگر ذخیره شدند." : "Project and media saved in this browser."); }
    } catch { if (latestSnapshot.current === project) setSaveState("error"); }
  }

  async function retryRestore() {
    try { const saved = await loadProject(); const next = saved || createProject(fa ? "پروژهٔ بی‌نام" : "Untitled project"); await saveProject(next); await setActiveProject(next.id); setProject(next); setRestoreFailed(false); setAutosaveEnabled(true); setSaveState("saved"); setSupportedFormats(getSupportedExportFormats()); }
    catch { setSaveState("error"); }
  }

  function discardFailedRestore() {
    const next = createProject(fa ? "پروژهٔ بی‌نام" : "Untitled project");
    setProject(next); setRestoreFailed(false); setAutosaveEnabled(true); setSaveState("dirty"); setSupportedFormats(getSupportedExportFormats());
    void saveProject(next).then(() => setActiveProject(next.id)).catch(() => setSaveState("error"));
  }

  async function switchProject(next: EditorProject, restoringVersion = false) {
    if (busy && !restoringVersion) return;
    setSwitchingProject(true); setPlaying(false);
    try {
      if (project && autosaveEnabled && !restoringVersion) await saveProject(project);
      await saveProject(next); await setActiveProject(next.id);
      latestSnapshot.current = next;
      setHistory([]); setFuture([]); setShowOriginal(false); setProject(next); setSelectedId(""); setPlayhead(0); setSaveState("saved"); setNotice(""); setLibraryOpen(false); setCloudOpen(false);
    } catch (error) { if (restoringVersion) throw error; setNotice(fa ? "بازکردن پروژه ممکن نشد؛ فضای ذخیره‌سازی مرورگر را بررسی کن." : "Could not open the project. Check browser storage."); }
    finally { setSwitchingProject(false); }
  }

  async function newProject() {
    await switchProject(createProject(fa ? "پروژهٔ بی‌نام" : "Untitled project"));
  }

  async function openLibrary() {
    if (!project || busy) return;
    setPlaying(false);
    try { await saveProject(project); await setActiveProject(project.id); setLibraryOpen(true); }
    catch { setSaveState("error"); setNotice(fa ? "ذخیرهٔ پروژهٔ فعلی ممکن نشد؛ پیش از جابه‌جایی فایل پشتیبان بگیر." : "Could not save this project. Make a backup before switching projects."); }
  }

  function addMedia(assetId: string) {
    if (!project || busy) return;
    const asset = project.assets.find((item) => item.id === assetId);
    if (!asset) return;
    setPlaying(false);
    const clip = { id: crypto.randomUUID(), assetId, name: asset.name, inPoint: 0, outPoint: asset.duration, volume: 1, appearance: asset.kind !== "audio" && project.templateAppearance ? { ...project.templateAppearance, title: project.clips.length ? "" : project.templateAppearance.title } : undefined };
    if (asset.kind === "audio") {
      if ((project.overlays?.length || 0) >= 12) { setNotice(fa ? "حداکثر ۱۲ لایهٔ هم‌زمان پشتیبانی می‌شود." : "Up to 12 secondary layers are supported."); return; }
      commit({ ...project, overlays: [...(project.overlays || []), { ...clip, start: playhead }] });
    } else { commit({ ...project, clips: [...project.clips, clip] }); setSelectedId(clip.id); }
  }

  function trimChange(event: ChangeEvent<HTMLInputElement>, field: "inPoint" | "outPoint") {
    if (event.target.value !== "") patchSelected({ [field]: Number(event.target.value) });
  }

  if (!project) return <div className="editor-loading" role="status">{fa ? "در حال بازکردن استودیو…" : "Opening your studio…"}</div>;
  const splitEnabled = Boolean(active && !active.clip.playback?.freeze && clipTimeAtSource(active.clip, active.sourceTime) >= MIN_CLIP_DURATION - 1e-9 && clipDuration(active.clip) - clipTimeAtSource(active.clip, active.sourceTime) >= MIN_CLIP_DURATION - 1e-9);

  return <div className="nc-editor" aria-label={fa ? "استودیوی تدوین نماکات" : "NamaCut video editor"}>
    {libraryOpen && <ProjectLibrary currentId={project.id} disabled={busy} fa={fa} onOpen={(next) => void switchProject(next)} onNew={() => void newProject()} onClose={() => setLibraryOpen(false)}/>}
    {cloudOpen && <CloudProjects fa={fa} currentProject={project} disabled={busy} onOpen={(next) => void switchProject(next)} onClose={() => setCloudOpen(false)}/>}
    <header className="editor-header">
      <Link className="brand editor-brand" href="/" aria-label={fa ? "خانهٔ نماکات" : "NamaCut home"}><span className="brand-mark"><span/><span/><span/></span><span>nama<span className="brand-accent">cut</span></span><small>BETA</small></Link>
      <div className="editor-project-title"><label htmlFor="project-name" className="sr-only">{fa ? "نام پروژه" : "Project name"}</label><input id="project-name" maxLength={80} value={project.name} disabled={busy} onChange={(event) => commit({ ...project, name: event.target.value })}/><span className={`editor-save-state ${saveState === "error" ? "is-error" : ""}`} role="status">{saveState === "saved" ? (fa ? "ذخیره در مرورگر" : "Saved in browser") : saveState === "error" ? (fa ? "ذخیره ناموفق؛ فضای مرورگر را بررسی کن" : "Not saved; check browser storage") : (fa ? "در انتظار ذخیره…" : "Saving…")}</span></div>
      <div className="editor-header-actions"><button className="editor-button" disabled={busy} onClick={() => { setPlaying(false); setCloudOpen(true); }}>{fa ? "پشتیبان ابری" : "Cloud backups"}</button><button className="editor-button" onClick={() => void openLibrary()} disabled={busy}>{fa ? "پروژه‌ها و پشتیبان" : "Projects & backups"}</button><button className="editor-button editor-icon-only" onClick={() => void saveNow()} disabled={busy} title={fa ? "ذخیره پروژه" : "Save project"} aria-label={fa ? "ذخیره پروژه" : "Save project"}><EditorIcon name="save"/></button><button className="editor-button" onClick={toggleLocale}>{fa ? "EN" : "فا"}</button><Link className="editor-account" href={localOnly ? "/login" : "/profile"}>{fa ? (localOnly ? "ورود" : "حساب من") : (localOnly ? "Sign in" : "Account")}</Link><button className="editor-button editor-primary" disabled={!project.clips.length || busy} onClick={() => void renderExport()}><EditorIcon name="download"/>{fa ? "خروجی ویدیو" : "Export video"}</button></div>
    </header>

    <div className="editor-local-notice"><span className="editor-status-dot"/>{fa ? "استودیوی محلی · فایل‌ها در مرورگر می‌مانند؛ بارگذاری فقط با انتخاب پشتیبان ابری انجام می‌شود." : "Local studio · Media stays in this browser unless you explicitly upload a cloud backup."}<span>{fa ? "پاک‌کردن داده‌های مرورگر، پروژه را حذف می‌کند." : "Clearing browser data removes the project."}</span></div>

    {restoreFailed && <div className="editor-notice" role="alert"><span>{fa ? "بازکردن پروژهٔ ذخیره‌شده ممکن نشد. برای حفظ فایل قبلی، ذخیرهٔ خودکار متوقف است." : "Could not restore your saved project. Autosave is paused to protect the previous copy."}</span><button className="editor-button" onClick={() => void retryRestore()}>{fa ? "تلاش دوباره" : "Retry restore"}</button><button className="editor-button" onClick={discardFailedRestore}>{fa ? "شروع پروژهٔ خالی" : "Start empty project"}</button></div>}

    {notice && <div className="editor-notice" role="status"><span>{notice}</span><button onClick={() => setNotice("")} aria-label={fa ? "بستن پیام" : "Dismiss message"}>×</button></div>}

    {exportProgress !== null && <section className="editor-export-progress" role="status" aria-live="polite"><div><strong>{fa ? `در حال ساخت خروجی ${exportFormat.toUpperCase()}` : `Rendering your ${exportFormat.toUpperCase()}`}</strong><span>{fa ? "خروجی به‌اندازهٔ طول ویدیو زمان می‌برد؛ این زبانه را فعال نگه دار." : "Export runs in real time. Keep this tab visible."}</span></div><progress value={exportProgress} max={1} aria-label={fa ? "پیشرفت خروجی" : "Export progress"}/><b dir="ltr">{Math.round(exportProgress * 100)}%</b><button className="editor-button" onClick={() => exportAbort.current?.abort()}>{fa ? "لغو" : "Cancel"}</button></section>}

    <div className="editor-panels">
      <aside className="editor-library" aria-labelledby="media-heading"><div className="editor-panel-heading"><h2 id="media-heading">{fa ? "رسانه‌های پروژه" : "Project media"}</h2><span>{project.assets.length.toLocaleString(locale)}</span></div><div className="editor-dropzone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void importFiles(event.dataTransfer.files); }}><EditorIcon name="upload"/><strong>{fa ? "ویدیوهایت را اینجا بیار" : "Bring your footage in"}</strong><p>{fa ? "فایل را بکش یا از رایانه انتخاب کن" : "Drop files or choose from your computer"}</p><button className="editor-button" onClick={() => inputRef.current?.click()} disabled={busy}>{importing ? (fa ? "در حال خواندن فایل…" : "Reading files…") : (fa ? "انتخاب ویدیو" : "Import video")}</button><small>MP4 / WebM · {fa ? "تا ۵۰۰ مگابایت در هر پروژه" : "500 MB per project"}</small><input ref={inputRef} type="file" accept="video/*,.mp4,.webm,.mov,.m4v" multiple hidden onChange={(event) => void importFiles(event.target.files)}/></div>
        <div className="editor-assets">{project.assets.map((asset) => <button key={asset.id} className="editor-asset" disabled={busy} title={fa ? "افزودن یک نسخه به انتهای تایم‌لاین" : "Add a copy to the end of the timeline"} onClick={() => addMedia(asset.id)}><span className="editor-asset-thumb" style={asset.thumbnail ? { backgroundImage: `url(${asset.thumbnail})` } : undefined}>{!asset.thumbnail && <EditorIcon name="film"/>}<small dir="ltr">{formatTime(asset.duration)}</small></span><span><b>{asset.name}</b><small dir="ltr">{asset.kind === "audio" ? "AUDIO" : `${asset.width} × ${asset.height}`}</small></span><EditorIcon name="plus"/></button>)}</div>
        <div className="editor-library-footer"><EditorIcon name="save"/><p>{fa ? "ذخیرهٔ خودکار روی همین دستگاه؛ پشتیبان ابری با انتخاب خودت و پس از ورود." : "Autosaved on this device. Optional cloud backups require sign-in."}</p><button className="editor-button" onClick={() => void newProject()} disabled={busy}>{fa ? "پروژهٔ تازه" : "New project"}</button></div>
      </aside>

      <section className="editor-monitor" aria-labelledby="preview-heading"><div className="editor-panel-heading"><h2 id="preview-heading">{fa ? "پیش‌نمایش" : "Preview"}</h2><span dir="ltr">{activeAsset ? `${activeAsset.width} × ${activeAsset.height}` : "16:9"}</span></div><div className="editor-viewer">{activeAsset ? <><video ref={videoRef} className="editor-source-video" playsInline preload="auto" aria-label={fa ? "پیش‌نمایش ویدیوی پروژه" : "Project video preview"} onLoadedData={paintPreview} onSeeked={paintPreview} onTimeUpdate={previewTime} onEnded={previewTime} onError={() => { setPlaying(false); setNotice(fa ? "این ویدیو در مرورگر پخش نمی‌شود؛ فرمت دیگری امتحان کن." : "This video cannot play in the browser. Try a different format."); }}/><div className="editor-preview-stage" style={{ width: `min(100%, ${420 * previewWidth / previewHeight}px)`, aspectRatio: `${previewWidth}/${previewHeight}` }}><canvas ref={canvasRef} width={previewWidth} height={previewHeight} role="img" aria-label={fa ? "پیش‌نمایش تدوین با لایه‌ها و رنگ" : "Edited preview with layers and color"}/>{safeGuides && !showOriginal && <div className="editor-safe-guide" aria-hidden="true"><span>{fa ? "محدودهٔ امن متن" : "Text safe area"}</span></div>}</div></> : <div className="editor-empty-preview"><span><EditorIcon name="film"/></span><h1>{fa ? "قصه‌ات از اینجا شروع می‌شه." : "Your story starts here."}</h1><p>{fa ? "یک ویدیو وارد کن؛ کات اول منتظر توست." : "Import a video. Your first cut is waiting."}</p><button className="editor-button editor-primary" onClick={() => inputRef.current?.click()} disabled={busy}><EditorIcon name="plus"/>{fa ? "واردکردن اولین ویدیو" : "Import your first video"}</button></div>}</div><div className="editor-compare-bar"><button className="editor-button" disabled={!active || busy} aria-pressed={showOriginal} onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setShowOriginal(true); }} onPointerUp={() => setShowOriginal(false)} onPointerCancel={() => setShowOriginal(false)} onLostPointerCapture={() => setShowOriginal(false)} onKeyDown={(event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); setShowOriginal(true); } }} onKeyUp={(event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); setShowOriginal(false); } }} onBlur={() => setShowOriginal(false)}>{fa ? "نگه دار: تصویر اصلی" : "Hold: original picture"}</button><span>{showOriginal ? (fa ? "تصویر اصلی بدون تغییرات بصری" : "Original picture without visual edits") : (fa ? "رها کن: نسخهٔ تدوین‌شده" : "Release to see your edit")}</span></div><div className="editor-transport" dir="ltr"><span className="editor-timecode">{formatTime(playhead)}<small> / {formatTime(total)}</small></span><div><button className="editor-button editor-icon-only" aria-label={fa ? "رفتن به آغاز" : "Go to start"} onClick={() => seek(0)} disabled={!active || busy}><EditorIcon name="back"/></button><button className="editor-play" aria-label={playing ? (fa ? "توقف پخش" : "Pause") : (fa ? "پخش" : "Play")} onClick={togglePlay} disabled={!active || busy}><EditorIcon name={playing ? "pause" : "play"}/></button><button className="editor-button editor-icon-only" aria-label={fa ? "رفتن به پایان" : "Go to end"} onClick={() => { setPlaying(false); seek(total); }} disabled={!active || busy}><EditorIcon name="next"/></button></div><span className="editor-key-hint">Space · {fa ? "پخش / توقف" : "Play / pause"}</span></div></section>

      <aside className="editor-inspector" aria-labelledby="clip-heading"><div className="editor-panel-heading"><h2 id="clip-heading">{fa ? "تنظیمات کلیپ" : "Clip settings"}</h2><EditorIcon name="film"/></div>{selected && selectedAsset ? <div className="editor-inspector-content"><span className="editor-eyebrow">{fa ? "کلیپ انتخاب‌شده" : "SELECTED CLIP"}</span><h3>{selected.name}</h3><div className="editor-trim-fields"><label>{fa ? "شروع (ثانیه)" : "In (seconds)"}<input aria-label={fa ? "شروع کلیپ" : "Clip in point"} type="number" dir="ltr" min={0} max={selected.outPoint - MIN_CLIP_DURATION} step={0.1} value={Number(selected.inPoint.toFixed(2))} disabled={busy} onChange={(event) => trimChange(event, "inPoint")}/></label><label>{fa ? "پایان (ثانیه)" : "Out (seconds)"}<input aria-label={fa ? "پایان کلیپ" : "Clip out point"} type="number" dir="ltr" min={selected.inPoint + MIN_CLIP_DURATION} max={selectedAsset.duration} step={0.1} value={Number(selected.outPoint.toFixed(2))} disabled={busy} onChange={(event) => trimChange(event, "outPoint")}/></label></div><div className="editor-clip-duration"><span>{fa ? "مدت کلیپ" : "Clip duration"}</span><b dir="ltr">{formatTime(clipDuration(selected))}</b></div><label className="editor-volume">{fa ? "صدای کلیپ" : "Clip volume"}<span dir="ltr">{Math.round(selected.volume * 100)}%</span><input aria-label={fa ? "صدای کلیپ" : "Clip volume"} dir="ltr" type="range" min={0} max={1} step={0.01} value={selected.volume} disabled={busy} onChange={(event) => patchSelected({ volume: Number(event.target.value) })}/></label><Waveform asset={selectedAsset} inPoint={selected.inPoint} outPoint={selected.outPoint} fa={fa}/><AudioControls clip={selected} fa={fa} disabled={busy} onChange={patchSelected}/><ClipAppearanceControls clip={selected} fa={fa} disabled={busy} onChange={patchSelected}/><TransitionControls clip={selected} nextClip={project.clips[project.clips.indexOf(selected) + 1]} fa={fa} disabled={busy} onChange={patchSelected}/><div className="editor-order-actions"><button className="editor-button" disabled={busy || project.clips.indexOf(selected) === 0} onClick={() => { setPlaying(false); commit({ ...project, clips: moveClip(project.clips, selected.id, -1) }); seek(0); }}><EditorIcon name="back"/>{fa ? "زودتر" : "Earlier"}</button><button className="editor-button" disabled={busy || project.clips.indexOf(selected) === project.clips.length - 1} onClick={() => { setPlaying(false); commit({ ...project, clips: moveClip(project.clips, selected.id, 1) }); seek(0); }}>{fa ? "دیرتر" : "Later"}<EditorIcon name="next"/></button></div><button className="editor-button editor-danger" onClick={deleteSelected} disabled={busy}><EditorIcon name="trash"/>{fa ? "حذف از تایم‌لاین" : "Remove from timeline"}</button></div> : <div className="editor-inspector-empty"><EditorIcon name="cut"/><p>{fa ? "یک کلیپ را از تایم‌لاین انتخاب کن تا زمان و صدایش را تنظیم کنی." : "Select a timeline clip to adjust its trim and volume."}</p></div>}<div className="editor-export-settings"><FrameControls project={project} clip={selected} fa={fa} disabled={busy} guides={safeGuides} onGuides={setSafeGuides} onChange={(next) => { setPlaying(false); commit(next); }} onClipChange={patchSelected} onPublishApply={(preset) => { setResolution(String(preset.resolution)); if (supportedFormats.includes(preset.format)) setExportFormat(preset.format); else if (supportedFormats.length) setExportFormat((current) => supportedFormats.includes(current) ? current : supportedFormats[0]); }}/><h3>{fa ? "تنظیم خروجی" : "Export settings"}</h3><label htmlFor="export-resolution">{fa ? "کیفیت ویدیو" : "Video resolution"}</label><select id="export-resolution" value={resolution} onChange={(event) => setResolution(event.target.value)} disabled={busy}><option value="720">720p · HD</option><option value="1080">1080p · Full HD</option></select><label htmlFor="export-format">{fa ? "قالب فایل" : "File format"}</label><select id="export-format" value={exportFormat} onChange={(event) => setExportFormat(event.target.value as ExportFormat)} disabled={busy}><option value="webm" disabled={!supportedFormats.includes("webm")}>WebM</option><option value="mp4" disabled={!supportedFormats.includes("mp4")}>MP4</option></select><p>{fa ? "خروجی با صدای اصلی، لایه‌ها و تغییرات رنگ ساخته می‌شود. زمان ساخت تقریباً برابر طول ویدیو است؛ نسبت قاب از تنظیمات بالا پیروی می‌کند." : "Includes audio, subtitles, branding and color edits. Renders in real time using your chosen frame."}</p></div></aside>
    </div>

    <section className="editor-timeline" aria-labelledby="timeline-heading"><div className="editor-timeline-toolbar"><div><h2 id="timeline-heading">{fa ? "تایم‌لاین" : "Timeline"}</h2><span>{project.clips.length.toLocaleString(locale)} {fa ? "کلیپ" : "clips"}</span><i/><button className="editor-button editor-icon-only" aria-label={fa ? "واگرد" : "Undo"} title="Ctrl+Z" disabled={!history.length || busy} onClick={undo}><EditorIcon name="undo"/></button><button className="editor-button editor-icon-only" aria-label={fa ? "انجام دوباره" : "Redo"} title="Ctrl+Shift+Z" disabled={!future.length || busy} onClick={redo}><EditorIcon name="redo"/></button><button className="editor-button" disabled={!splitEnabled || busy} onClick={split} title="S"><EditorIcon name="cut"/>{fa ? "برش" : "Split"}</button></div><label className="editor-zoom">{fa ? "بزرگ‌نمایی" : "Zoom"}<input aria-label={fa ? "بزرگ‌نمایی تایم‌لاین" : "Timeline zoom"} type="range" min={12} max={100} value={zoom} onChange={(event) => setZoom(Number(event.target.value))}/></label></div><InteractiveTimeline project={project} selectedId={selected?.id || ""} playhead={playhead} zoom={zoom} fa={fa} disabled={busy} onSelect={(id) => { setPlaying(false); setSelectedId(id); }} onSeek={seek} onChange={(next) => { setPlaying(false); commit(next); setPlayhead(0); if (videoRef.current && videoRef.current.readyState >= 1 && next.clips[0]?.id === active?.clip.id) videoRef.current.currentTime = sourceAtClipTime(next.clips[0], 0); }} renderWaveform={(asset, clip) => <Waveform asset={asset} inPoint={clip.inPoint} outPoint={clip.outPoint} fa={fa}/>}/><footer className="editor-timeline-footer"><span>{fa ? "S: برش · Delete: حذف · Ctrl+Z: واگرد" : "S: split · Delete: remove · Ctrl+Z: undo"}</span><span dir="ltr">{formatTime(total)} · {exportFormat.toUpperCase()}</span></footer></section>
    <SecondaryTracks project={project} fa={fa} disabled={busy} playhead={playhead} onChange={(next) => { setPlaying(false); commit(next); }} onImport={(files) => void importFiles(files)}/>
    <SpeedControls key={`speed-${project.id}`} project={project} clip={selected} fa={fa} disabled={busy} playhead={playhead} onSeek={seek} onChange={applyProjectEdit}/>
    <MotionControls key={`motion-${project.id}`} project={project} clip={selected} fa={fa} disabled={busy} playhead={playhead} onBusyChange={(value) => { if (value) setPlaying(false); setMotionBusy(value); }} onChange={(next) => applyProjectEdit(next, playhead)} onSeek={seek}/>
    <AnalysisTools key={`analysis-${project.id}`} project={project} fa={fa} disabled={busy} onBusyChange={(value) => { if (value) setPlaying(false); setAnalysisBusy(value); }} onChange={(next) => applyProjectEdit(next)} onSeek={seek} onPreviewRange={previewRange}/>
    <VoiceRecorder key={`voice-${project.id}`} project={project} fa={fa} disabled={busy} playhead={playhead} onBusyChange={setVoiceBusy} onPlayingChange={setPlaying} onSeek={seek} onAddTake={(asset, layer) => { setPlaying(false); commit({ ...project, assets: [...project.assets, asset], overlays: [...(project.overlays || []), layer] }); }}/>
    <AutomaticSubtitles key={`asr-${project.id}`} project={project} fa={fa} disabled={busy} onBusyChange={(value) => { if (value) setPlaying(false); setTranscriptionBusy(value); }} onChange={(next) => { setPlaying(false); commit(next); }}/>
    <SubtitleEditor project={project} fa={fa} disabled={busy} playhead={playhead} onChange={(next) => { setPlaying(false); commit(next); }} onSeek={seek}/>
    <ProjectTemplates project={project} fa={fa} disabled={busy} onChange={(next) => { setPlaying(false); commit(next); }}/>
    <ExportQueue key={`queue-${project.id}`} project={project} fa={fa} disabled={busy} formats={supportedFormats} onBusyChange={(value) => { if (value) setPlaying(false); setQueueBusy(value); }}/>
    <VersionHistory key={`versions-${project.id}`} project={project} fa={fa} disabled={busy} onBusyChange={(value) => { if (value) setPlaying(false); setVersionBusy(value); }} onRestore={(next) => switchProject(next, true)}/>
    <ProxyManager key={`proxy-${project.id}`} project={project} fa={fa} disabled={busy} quality={previewQuality} onQualityChange={setPreviewQuality} onBusyChange={(value) => { if (value) setPlaying(false); setProxyBusy(value); }} onAvailable={setPreviewProxies}/>
    <StorageManager project={project} fa={fa} disabled={busy} onChange={(next) => { setPlaying(false); commit(next); }} onOpenLibrary={() => void openLibrary()}/>
  </div>;
}
