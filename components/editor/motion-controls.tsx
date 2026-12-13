"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { clipDuration, clipStartTime, sourceAtClipTime, timelineDuration, type EditorProject, type MotionKeyframe, type TimelineClip } from "@/lib/editor/model";
import { MAX_MOTION_KEYS, mergeTrackedMotion, resolveMotionKeyframes, type MotionState } from "@/lib/editor/motion";
import { MAX_TRACKING_SECONDS, trackSubject, TrackingError, type TrackingPoint, type TrackingResult } from "@/lib/editor/tracking";
import "./motion-controls.css";

type Props = { project: EditorProject; clip?: TimelineClip; fa: boolean; disabled: boolean; playhead: number; onBusyChange: (busy: boolean) => void; onChange: (project: EditorProject) => void; onSeek: (time: number) => void };
type Target = "picture" | "title" | "logo";
type Draft = TrackingResult & { clipId: string; projectId: string; revision: number };

export function MotionControls(props: Props) {
  const { project, clip, fa, disabled, playhead, onChange, onSeek } = props;
  const [target, setTarget] = useState<Target>("picture");
  const [editor, setEditor] = useState<{ key: string; value: MotionState & { easing: "linear" | "ease-in-out" } } | null>(null);
  const [selection, setSelection] = useState<{ clipId: string; point: TrackingPoint } | null>(null);
  const [region, setRegion] = useState(.2), [working, setWorking] = useState(false), [progress, setProgress] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null), [message, setMessage] = useState(""), [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null), canvas = useRef<HTMLCanvasElement>(null), abort = useRef<AbortController | null>(null);
  const mounted = useRef(false), running = useRef(false), latest = useRef(props);
  useEffect(() => { latest.current = props; }, [props]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; abort.current?.abort(); if (running.current) latest.current.onBusyChange(false); }; }, []);
  const clipIndex = clip ? project.clips.findIndex((item) => item.id === clip.id) : -1;
  const start = clipIndex >= 0 ? clipStartTime(project.clips, clipIndex) : 0;
  const duration = target === "logo" ? timelineDuration(project.clips) : clip ? clipDuration(clip) : 0;
  const time = Math.min(duration, Math.round(Math.max(0, Math.min(duration, target === "logo" ? playhead : playhead - start)) * 1000) / 1000);
  const keys = target === "logo" ? project.branding?.keyframes || [] : clip?.motion?.[target] || [];
  const defaults: MotionState = target === "logo" ? { x: project.branding?.logoX ?? .04, y: project.branding?.logoY ?? .04, scale: 1, opacity: 1 } : target === "title" ? { x: .5, y: clip?.appearance?.titlePosition === "top" ? .15 : clip?.appearance?.titlePosition === "center" ? .5 : .85, scale: 1, opacity: 1 } : { x: clip?.framing?.x ?? .5, y: clip?.framing?.y ?? .5, scale: clip?.framing?.scale ?? 1, opacity: 1 };
  const editorKey = `${project.id}:${clip?.id}:${target}:${time}`;
  const value = editor?.key === editorKey ? editor.value : { ...resolveMotionKeyframes(keys, time, defaults), easing: keys.find((key) => Math.abs(key.time - time) < .001)?.easing || "linear" as const };
  const available = target === "logo" ? Boolean(project.branding?.logoDataUrl) : Boolean(clip && (target === "picture" || clip.appearance?.title?.trim()));
  const point = selection?.clipId === clip?.id ? selection!.point : { x: .5, y: .5 };
  const asset = project.assets.find((item) => item.id === clip?.assetId && item.kind !== "audio");
  const sourceStart = clip ? sourceAtClipTime(clip, 0) : 0;
  const currentDraft = draft?.projectId === project.id && draft.clipId === clip?.id ? draft : null;
  const stale = currentDraft !== null && currentDraft.revision !== project.updatedAt;

  const redraw = useEffectEvent(() => {
    const media = video.current, element = canvas.current;
    if (!media || !element || media.readyState < 2 || !media.videoWidth) return;
    const ratio = Math.min(384 / media.videoWidth, 216 / media.videoHeight, 1);
    element.width = Math.max(8, Math.round(media.videoWidth * ratio)); element.height = Math.max(8, Math.round(media.videoHeight * ratio));
    const context = element.getContext("2d"); if (!context) return;
    context.drawImage(media, 0, 0, element.width, element.height);
    const size = Math.min(element.width, element.height) * region;
    context.strokeStyle = "#ffffff"; context.lineWidth = 3; context.strokeRect(point.x * element.width - size / 2, point.y * element.height - size / 2, size, size);
    context.strokeStyle = "#16131d"; context.lineWidth = 1; context.strokeRect(point.x * element.width - size / 2 - 2, point.y * element.height - size / 2 - 2, size + 4, size + 4);
  });
  useEffect(() => {
    const media = video.current;
    if (!media || !asset) return;
    const url = URL.createObjectURL(asset.blob);
    const seek = () => { media.currentTime = sourceStart; };
    const ready = () => redraw();
    media.addEventListener("loadedmetadata", seek); media.addEventListener("loadeddata", ready); media.addEventListener("seeked", ready); media.src = url;
    return () => { abort.current?.abort(); media.pause(); media.removeEventListener("loadedmetadata", seek); media.removeEventListener("loadeddata", ready); media.removeEventListener("seeked", ready); media.removeAttribute("src"); media.load(); URL.revokeObjectURL(url); };
  }, [asset, sourceStart]);
  useEffect(() => { redraw(); }, [point.x, point.y, region]);

  function persist(next: MotionKeyframe[]) {
    if (disabled) return;
    if (target === "logo") onChange({ ...project, branding: { ...project.branding, keyframes: next } });
    else if (clip) onChange({ ...project, clips: project.clips.map((item) => item.id === clip.id ? { ...item, motion: { ...item.motion, [target]: next } } : item) });
  }
  function changeValue(patch: Partial<typeof value>) { setEditor({ key: editorKey, value: { ...value, ...patch } }); }
  function selectPoint(next: TrackingPoint) { if (clip && !disabled && !working) setSelection({ clipId: clip.id, point: { x: Math.max(0, Math.min(1, next.x)), y: Math.max(0, Math.min(1, next.y)) } }); }
  async function track() {
    if (!clip || !asset || disabled || running.current) return;
    const controller = new AbortController(); abort.current = controller; running.current = true;
    setWorking(true); setProgress(0); setDraft(null); setError(""); setMessage(""); latest.current.onBusyChange(true);
    try {
      const result = await trackSubject({ asset, clip, point, regionSize: region, frame: project.frame, signal: controller.signal, onProgress: (next) => { if (mounted.current) setProgress(next); } });
      if (mounted.current && !controller.signal.aborted && latest.current.project.id === project.id && latest.current.clip?.id === clip.id) setDraft({ ...result, clipId: clip.id, projectId: project.id, revision: project.updatedAt });
    } catch (reason) {
      if (mounted.current) {
        if (controller.signal.aborted) setMessage(fa ? "ردیابی لغو شد؛ کی‌فریم‌های قبلی حفظ شدند." : "Tracking cancelled. Existing keyframes are intact.");
        else { const code = reason instanceof TrackingError ? reason.code : "decode-failed"; const messages = { "source-too-large": ["کلیپ را به حداکثر ۱۲۰ ثانیه کوتاه کن؛ منبع باید زیر ۹۶ مگابایت و ۲۰ دقیقه باشد.", "Trim the clip to 120 seconds or less; its source must be under 96 MiB / 20 minutes."], "low-texture": ["ناحیهٔ انتخابی یکنواخت است؛ لبه یا بافت مشخصی را همراه سوژه انتخاب کن.", "The selected patch has little texture. Include a distinct edge or pattern."], "subject-lost": ["سوژه از دست رفت؛ ناحیهٔ مشخص‌تر یا کلیپ کوتاه‌تری انتخاب کن. نتیجه‌ای اعمال نشد.", "The subject was lost. Choose a clearer patch or shorter clip. No motion was applied."], "decode-failed": ["خواندن فریم‌های منبع ممکن نشد؛ قالب ویدیو را بررسی کن.", "Source frames could not be decoded. Check the video format."], "invalid-selection": ["نقطه و اندازهٔ ناحیهٔ ردیابی را بررسی کن.", "Check the tracking point and patch size."] }; setError(messages[code][fa ? 0 : 1]); }
      }
    } finally { running.current = false; if (abort.current === controller) abort.current = null; if (mounted.current) { setWorking(false); latest.current.onBusyChange(false); } }
  }

  return <details className="advanced-tools editor-motion-controls"><summary>{fa ? "کی‌فریم حرکت و ردیابی سوژه" : "Motion keyframes & subject tracking"}<span>{keys.length} / {MAX_MOTION_KEYS}</span></summary><div className="advanced-content">
    <p>{fa ? "حرکت تصویر، عنوان یا لوگو را با موقعیت، بزرگ‌نمایی و شفافیت بساز. زمان تصویر و عنوان نسبت به شروع کلیپ است؛ زمان لوگو روی کل پروژه است." : "Animate picture, title or logo position, scale and opacity. Picture/title times are relative to the clip; logo times use the project timeline."}</p>
    <div className="advanced-row"><label>{fa ? "هدف حرکت" : "Motion target"}<select aria-label={fa ? "هدف حرکت" : "Motion target"} value={target} disabled={disabled} onChange={(event) => setTarget(event.target.value as Target)}><option value="picture">{fa ? "تصویر" : "Picture"}</option><option value="title">{fa ? "عنوان" : "Title"}</option><option value="logo">{fa ? "لوگو" : "Logo"}</option></select></label><label>{fa ? "زمان کی‌فریم (ثانیه)" : "Keyframe time (seconds)"}<input aria-label={fa ? "زمان حرکت" : "Motion time"} dir="ltr" type="number" min={0} max={duration} step={.01} value={time} disabled={disabled || !available} onChange={(event) => { const next = event.target.valueAsNumber; if (Number.isFinite(next) && next >= 0 && next <= duration) onSeek((target === "logo" ? 0 : start) + next); }}/></label></div>
    {!available && <p role="status">{target === "logo" ? (fa ? "ابتدا از بخش قالب‌ها یک لوگو اضافه کن." : "Add a logo in Templates & branding first.") : target === "title" ? (fa ? "ابتدا برای کلیپ انتخاب‌شده عنوان بنویس." : "Add a title to the selected clip first.") : (fa ? "یک کلیپ را انتخاب کن." : "Select a video clip first.")}</p>}
    <div className="advanced-row">{([{ key: "x", name: fa ? "موقعیت افقی حرکت" : "Motion horizontal position", min: 0, max: 1 }, { key: "y", name: fa ? "موقعیت عمودی حرکت" : "Motion vertical position", min: 0, max: 1 }, { key: "scale", name: fa ? "بزرگ‌نمایی حرکت" : "Motion scale", min: target === "picture" ? 1 : .25, max: 3 }, { key: "opacity", name: fa ? "شفافیت حرکت" : "Motion opacity", min: 0, max: 1 }] as const).map((field) => <label key={field.key}>{field.name}<input aria-label={field.name} dir="ltr" type="number" min={field.min} max={field.max} step={.01} disabled={disabled || !available} value={Number(value[field.key].toFixed(3))} onChange={(event) => { const next = event.target.valueAsNumber; if (Number.isFinite(next) && next >= field.min && next <= field.max) changeValue({ [field.key]: next }); }}/></label>)}<label>{fa ? "نرمی حرکت" : "Motion easing"}<select aria-label={fa ? "نرمی حرکت" : "Motion easing"} disabled={disabled || !available} value={value.easing} onChange={(event) => changeValue({ easing: event.target.value as "linear" | "ease-in-out" })}><option value="linear">{fa ? "خطی" : "Linear"}</option><option value="ease-in-out">{fa ? "آرام در ابتدا و انتها" : "Ease in / out"}</option></select></label></div>
    <div className="advanced-row"><button className="editor-button editor-primary" disabled={disabled || !available || keys.length >= MAX_MOTION_KEYS && !keys.some((key) => Math.abs(key.time - time) < .001)} onClick={() => persist([...keys.filter((key) => Math.abs(key.time - time) >= .001), { time, ...value }].sort((a, b) => a.time - b.time))}>{fa ? "افزودن / اصلاح کی‌فریم در نشانگر" : "Add/update keyframe at playhead"}</button></div>
    <ol className="advanced-list editor-motion-keys">{keys.map((key, index) => <li key={`${target}-${index}`}><div><b dir="ltr">{key.time.toFixed(2)} s · x {(key.x ?? defaults.x).toFixed(2)} · y {(key.y ?? defaults.y).toFixed(2)} · ×{(key.scale ?? 1).toFixed(2)} · α {(key.opacity ?? 1).toFixed(2)}</b><small>{key.easing === "ease-in-out" ? (fa ? "حرکت نرم" : "Ease in / out") : (fa ? "خطی" : "Linear")}</small></div><button className="editor-button" disabled={disabled} aria-label={`${fa ? "رفتن به کی‌فریم" : "Go to keyframe"} ${key.time.toFixed(2)}`} onClick={() => onSeek((target === "logo" ? 0 : start) + key.time)}>{fa ? "پیش‌نمایش / اصلاح" : "Preview / edit"}</button><button className="editor-button" disabled={disabled} aria-label={`${fa ? "حذف کی‌فریم" : "Delete keyframe"} ${index + 1}`} onClick={() => persist(keys.filter((_item, position) => position !== index))}>{fa ? "حذف" : "Delete"}</button></li>)}</ol>
    <section className="editor-subject-tracking" aria-label={fa ? "ردیابی سوژه" : "Subject tracking"}><h3>{fa ? "ردیابی محلی سوژه" : "Local subject tracking"}</h3><p>{fa ? "در فریم اول یک لبه یا بافت متمایز از سوژه انتخاب کن. تطبیق ناحیهٔ تصویری با حداکثر دو نمونه در ثانیه انجام می‌شود؛ تشخیص چهره نیست و در پوشیدگی یا حرکت سریع ممکن است سوژه گم شود. برای دنبال‌کردن، قاب را پرکردن / برش بده یا بزرگ‌نمایی کن. نتیجه را بازبینی و با کی‌فریم‌ها اصلاح کن." : "Choose a distinct edge or textured patch in the first frame. Local template matching samples at up to 2 fps; it does not recognize faces and can lose occluded or fast subjects. Use crop/fill or zoom to leave room for the frame to follow. Review and correct the resulting keyframes."}</p>
      {asset && clip && <><video ref={video} hidden muted playsInline preload="auto"/><canvas ref={canvas} className="editor-tracking-canvas" role="button" tabIndex={disabled || working ? -1 : 0} aria-disabled={disabled || working} aria-label={fa ? "انتخاب نقطهٔ ردیابی؛ کلیک یا کلیدهای جهت" : "Tracking source: click or arrow keys to choose subject"} onClick={(event) => { const bounds = event.currentTarget.getBoundingClientRect(); selectPoint({ x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height }); }} onKeyDown={(event) => { const deltas: Record<string, TrackingPoint> = { ArrowLeft: { x: -.02, y: 0 }, ArrowRight: { x: .02, y: 0 }, ArrowUp: { x: 0, y: -.02 }, ArrowDown: { x: 0, y: .02 } }; const delta = deltas[event.key]; if (delta) { event.preventDefault(); selectPoint({ x: point.x + delta.x, y: point.y + delta.y }); } }}/></>}
      <div className="advanced-row"><label>{fa ? "نقطهٔ افقی سوژه" : "Subject horizontal point"}<input aria-label={fa ? "نقطهٔ افقی سوژه" : "Subject horizontal point"} type="number" dir="ltr" min={0} max={1} step={.01} disabled={disabled || !clip} value={Number(point.x.toFixed(3))} onChange={(event) => { if (Number.isFinite(event.target.valueAsNumber)) selectPoint({ ...point, x: event.target.valueAsNumber }); }}/></label><label>{fa ? "نقطهٔ عمودی سوژه" : "Subject vertical point"}<input aria-label={fa ? "نقطهٔ عمودی سوژه" : "Subject vertical point"} type="number" dir="ltr" min={0} max={1} step={.01} disabled={disabled || !clip} value={Number(point.y.toFixed(3))} onChange={(event) => { if (Number.isFinite(event.target.valueAsNumber)) selectPoint({ ...point, y: event.target.valueAsNumber }); }}/></label><label>{fa ? "اندازهٔ ناحیهٔ ردیابی" : "Tracking patch size"}<input aria-label={fa ? "اندازهٔ ناحیهٔ ردیابی" : "Tracking patch size"} type="number" dir="ltr" min={.05} max={.5} step={.01} disabled={disabled} value={region} onChange={(event) => { const next = event.target.valueAsNumber; if (Number.isFinite(next) && next >= .05 && next <= .5) setRegion(next); }}/></label></div>
      <p>{fa ? "حد هر پردازش: کلیپ ۱۲۰ ثانیه، منبع ۹۶ مگابایت / ۲۰ دقیقه، حداکثر ۱۲۰ کی‌فریم خروجی. برای کلیپ طولانی‌تر ابتدا آن را برش بده." : "Per run: a 120-second clip, a 96 MiB / 20-minute source, and at most 120 output keys. Split longer clips before tracking."}</p><button className="editor-button" disabled={disabled || !asset || !clip || clipDuration(clip) > MAX_TRACKING_SECONDS} onClick={() => void track()}>{fa ? "ردیابی سوژهٔ انتخاب‌شده" : "Track selected subject"}</button>{working && <div className="advanced-row" role="status"><progress aria-label={fa ? "پیشرفت ردیابی" : "Tracking progress"} value={progress} max={1}/><span>{Math.round(progress * 100)}%</span><button className="editor-button" onClick={() => abort.current?.abort()}>{fa ? "لغو ردیابی" : "Cancel tracking"}</button></div>}
      {currentDraft && <div className="editor-tracking-draft"><p>{fa ? `${currentDraft.keyframes.length} کی‌فریم از ${currentDraft.samples} فریم؛ امتیاز تطبیق ${Math.round(currentDraft.confidence * 100)}٪. با اعمال، موقعیت تصویر جایگزین می‌شود و بزرگ‌نمایی و شفافیت قبلی حفظ می‌شوند.` : `${currentDraft.keyframes.length} keys from ${currentDraft.samples} frames; match score ${Math.round(currentDraft.confidence * 100)}%. Applying replaces picture position while retaining existing scale and opacity.`}</p>{stale && <p role="alert">{fa ? "پروژه تغییر کرده؛ ردیابی را دوباره انجام بده." : "The project changed. Track again before applying."}</p>}<button className="editor-button editor-primary" disabled={disabled || stale || !clip} onClick={() => { if (!clip) return; const picture = mergeTrackedMotion(clip.motion?.picture, currentDraft.keyframes, { x: clip.framing?.x ?? .5, y: clip.framing?.y ?? .5, scale: clip.framing?.scale ?? 1, opacity: 1 }); onChange({ ...project, clips: project.clips.map((item) => item.id === clip.id ? { ...item, motion: { ...item.motion, picture } } : item) }); setDraft(null); setTarget("picture"); setMessage(fa ? "مسیر اعمال شد؛ برای اصلاح دستی به کی‌فریم برو." : "Tracked crop applied. Preview any keyframe to correct it manually."); }}>{fa ? "اعمال قاب ردیابی‌شده" : "Apply tracked crop"}</button></div>}
      {message && <p role="status">{message}</p>}{error && <p role="alert">{error}</p>}
    </section>
  </div></details>;
}
