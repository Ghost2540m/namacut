"use client";

import { useEffect, useRef, useState } from "react";
import type { EditorProject, MediaAsset, OverlayClip } from "@/lib/editor/model";
import { formatTime } from "@/lib/editor/model";
import { readMedia } from "@/lib/editor/media";
import { canAddVoiceTake, captureVoice, MAX_PENDING_VOICE_BYTES, MAX_VOICE_SECONDS, MAX_VOICE_TAKES, recordingErrorCode, voiceLayer, type RecordingErrorCode, type VoiceCapture } from "@/lib/editor/recording";
import "./voice-recorder.css";

type Props = { project: EditorProject; fa: boolean; disabled: boolean; playhead: number; onBusyChange: (busy: boolean) => void; onPlayingChange: (playing: boolean) => void; onSeek: (time: number) => void; onAddTake: (asset: MediaAsset, layer: OverlayClip) => void };
type Phase = "idle" | "permission" | "countdown" | "recording" | "paused" | "processing";
type Take = { asset: MediaAsset; name: string; start: number; url: string; projectId: string };

function wait(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); };
    const abort = () => { cleanup(); reject(new DOMException("Cancelled", "AbortError")); };
    const timer = setTimeout(() => { cleanup(); resolve(); }, milliseconds);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}

export function VoiceRecorder(props: Props) {
  const { project, fa, disabled, playhead } = props;
  const [phase, setPhase] = useState<Phase>("idle");
  const [countdownEnabled, setCountdownEnabled] = useState(true), [countdown, setCountdown] = useState(0);
  const [seconds, setSeconds] = useState(0), [takes, setTakes] = useState<Take[]>([]);
  const [error, setError] = useState<RecordingErrorCode | "layer-limit" | "project-full" | "take-limit" | null>(null), [message, setMessage] = useState("");
  const latest = useRef(props), mounted = useRef(false), operation = useRef(0);
  const capture = useRef<VoiceCapture | null>(null), abort = useRef<AbortController | null>(null);
  const urls = useRef(new Set<string>()), takeNumber = useRef(1);
  const audioElements = useRef(new Map<string, HTMLAudioElement>());
  useEffect(() => { latest.current = props; }, [props]);
  useEffect(() => {
    mounted.current = true;
    const operationRef = operation;
    const elements = audioElements.current, createdUrls = urls.current;
    return () => {
      mounted.current = false; operationRef.current++; abort.current?.abort(); capture.current?.cancel(); capture.current = null;
      elements.forEach((audio) => { audio.pause(); audio.removeAttribute("src"); audio.load(); });
      createdUrls.forEach((url) => URL.revokeObjectURL(url)); createdUrls.clear();
      latest.current.onPlayingChange(false); latest.current.onBusyChange(false);
    };
  }, []);
  const currentTakes = takes.filter((take) => take.projectId === project.id);
  const active = phase !== "idle";
  const unavailable = disabled && !active;

  async function start() {
    if (phase !== "idle" || disabled || abort.current) return;
    setError(null); setMessage("");
    if (currentTakes.length >= MAX_VOICE_TAKES || currentTakes.reduce((bytes, take) => bytes + take.asset.blob.size, 0) >= MAX_PENDING_VOICE_BYTES) { setError("take-limit"); return; }
    if (!window.isSecureContext) { setError("insecure"); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { setError("unsupported"); return; }
    const id = ++operation.current, projectId = project.id;
    const startAt = Math.max(0, Math.min(86400, Number.isFinite(playhead) ? playhead : 0));
    const controller = new AbortController(); abort.current = controller;
    setPhase("permission"); setSeconds(0); latest.current.onBusyChange(true); latest.current.onPlayingChange(false);
    audioElements.current.forEach((audio) => audio.pause());
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      if (!mounted.current || id !== operation.current || latest.current.project.id !== projectId || controller.signal.aborted) { stream.getTracks().forEach((track) => track.stop()); return; }
      if (countdownEnabled) {
        setPhase("countdown");
        for (let remaining = 3; remaining > 0; remaining--) { setCountdown(remaining); await wait(1000, controller.signal); }
      }
      if (!mounted.current || id !== operation.current || latest.current.project.id !== projectId) return;
      const session = captureVoice(stream, (elapsed) => { if (mounted.current && id === operation.current) setSeconds(elapsed); });
      capture.current = session; setPhase("recording");
      latest.current.onSeek(startAt); latest.current.onPlayingChange(true);
      const result = await session.result;
      if (!mounted.current || id !== operation.current || latest.current.project.id !== projectId) return;
      capture.current = null; setPhase("processing"); latest.current.onPlayingChange(false);
      const extension = result.blob.type.includes("mp4") ? "m4a" : result.blob.type.includes("ogg") ? "ogg" : "webm";
      const name = `${fa ? "برداشت" : "Voice take"} ${takeNumber.current++}`;
      const asset = await readMedia(new File([result.blob], `${name}.${extension}`, { type: result.blob.type }));
      if (!mounted.current || id !== operation.current || latest.current.project.id !== projectId) return;
      if (asset.duration > MAX_VOICE_SECONDS + 1) throw new Error("too-large");
      if (currentTakes.reduce((bytes, take) => bytes + take.asset.blob.size, 0) + asset.blob.size > MAX_PENDING_VOICE_BYTES) throw new Error("too-large");
      const url = URL.createObjectURL(asset.blob); urls.current.add(url);
      setTakes((items) => [...items, { asset, name, start: startAt, url, projectId }]);
      setMessage(result.elapsed >= MAX_VOICE_SECONDS ? (fa ? "حد پنج دقیقه رسید؛ برداشت آماده است. برای نگه‌داشتن در پروژه آن را اضافه کن." : "Five-minute limit reached. The take is ready; add it to keep it in the project.") : (fa ? "برداشت آمادهٔ شنیدن است؛ بهترین برداشت را به پروژه اضافه کن." : "Take ready to audition. Add your chosen take to the project."));
    } catch (reason) {
      if (mounted.current && id === operation.current && !(reason instanceof DOMException && reason.name === "AbortError")) setError(recordingErrorCode(reason));
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
      if (mounted.current && id === operation.current) { capture.current = null; abort.current = null; setPhase("idle"); latest.current.onPlayingChange(false); latest.current.onBusyChange(false); }
    }
  }

  function cancel() {
    operation.current++; abort.current?.abort(); capture.current?.cancel(); capture.current = null; abort.current = null;
    latest.current.onPlayingChange(false); latest.current.onBusyChange(false); setPhase("idle"); setSeconds(0);
    setMessage(fa ? "ضبط لغو شد؛ برداشت تازه‌ای نگه داشته نشد." : "Recording cancelled. No new take was kept.");
  }

  function removeTake(take: Take) {
    const audio = audioElements.current.get(take.asset.id); audio?.pause();
    setTakes((items) => items.filter((item) => item !== take)); URL.revokeObjectURL(take.url); urls.current.delete(take.url);
  }

  function addTake(take: Take) {
    if (disabled || phase !== "idle") return;
    const reason = canAddVoiceTake(latest.current.project, take.asset);
    if (reason) { setError(reason === "invalid-take" ? "failed" : reason); return; }
    const name = take.name.trim().slice(0, 100) || (fa ? "برداشت گویندگی" : "Voice take");
    const asset = { ...take.asset, name };
    try {
      latest.current.onAddTake(asset, voiceLayer(asset, take.start, name)); removeTake(take); setError(null);
      setMessage(fa ? "برداشت با نقش گوینده به لایه‌ها اضافه شد و همراه پروژه ذخیره می‌شود." : "Take added as a Voice layer and will be saved with the project.");
    } catch { setError("failed"); }
  }

  const errors = {
    unsupported: ["این مرورگر از ضبط صدا پشتیبانی نمی‌کند. Chrome یا Edge به‌روز را امتحان کن.", "Audio recording is unavailable in this browser. Try current Chrome or Edge."],
    insecure: ["برای دسترسی به میکروفن از HTTPS یا localhost استفاده کن.", "Microphone access requires HTTPS or localhost."],
    permission: ["اجازهٔ میکروفن داده نشد. مجوز همین سایت را در مرورگر بررسی و دوباره تلاش کن.", "Microphone permission was denied. Check this site's browser permission and retry."],
    "missing-device": ["میکروفنی پیدا نشد؛ اتصال دستگاه را بررسی کن.", "No microphone was found. Check your device connection."],
    "busy-device": ["میکروفن در دسترس نیست؛ برنامه‌های دیگر و تنظیم دستگاه را بررسی کن.", "The microphone is unavailable. Check other apps and the input device."],
    "device-lost": ["ارتباط میکروفن قطع شد؛ برداشت ناقص نگه داشته نشد.", "The microphone disconnected. The incomplete take was discarded."],
    "too-large": ["برداشت از حد ضبط بیشتر شد؛ رسانه‌های پروژه تغییری نکردند.", "The recording exceeded its size or duration limit. Project media is intact."],
    empty: ["ضبط خیلی کوتاه بود یا صدایی ضبط نشد؛ دست‌کم یک‌دهم ثانیه ضبط کن.", "The recording was empty or too short. Record at least 0.1 seconds."],
    failed: ["ضبط یا خواندن صدا ممکن نشد؛ مجوز میکروفن و قالب مرورگر را بررسی کن.", "Could not record or read the audio. Check microphone access and browser support."],
    "layer-limit": ["حداکثر ۱۲ لایه پشتیبانی می‌شود؛ پیش از افزودن، یک لایه را حذف کن.", "Up to 12 layers are supported. Remove a layer before adding this take."],
    "project-full": ["رسانه‌های پروژه از ۵۰۰ مگابایت بیشتر می‌شوند؛ ابتدا فضا آزاد کن.", "This would exceed 500 MB of project media. Free space before adding the take."],
    "take-limit": ["حداکثر ۸ برداشت و ۶۴ مگابایت برداشت موقت نگه داشته می‌شود؛ چند برداشت را اضافه یا حذف کن.", "Keep up to 8 pending takes / 64 MB. Add or discard some takes first."],
  };
  return <details className="editor-voice-recorder" open data-state={phase}>
    <summary>{fa ? "ضبط گویندگی" : "Voiceover recording"}<span dir="ltr">{currentTakes.length} / {MAX_VOICE_TAKES}</span></summary>
    <div className="editor-voice-content"><p>{fa ? "هم‌زمان با پیش‌نمایش، گویندگی ضبط کن. برای جلوگیری از ورود صدای پخش به میکروفن، هدفون استفاده کن. اجازهٔ میکروفن فقط با شروع ضبط درخواست می‌شود." : "Record narration while previewing the timeline. Use headphones to keep playback out of the microphone. Microphone permission is requested only when you start."}</p>
      <div className="editor-voice-toolbar"><button className="editor-button editor-voice-start" disabled={disabled || active || currentTakes.length >= MAX_VOICE_TAKES} onClick={() => void start()}><svg aria-hidden="true" viewBox="0 0 20 20" width="15" height="15"><circle cx="10" cy="10" r="6" fill="currentColor"/></svg>{fa ? "ضبط گویندگی" : "Record voiceover"}</button><label><input type="checkbox" disabled={unavailable || active} checked={countdownEnabled} onChange={(event) => setCountdownEnabled(event.target.checked)}/>{fa ? "شمارش معکوس ۳ ثانیه‌ای" : "3-second countdown"}</label><span className="editor-voice-clock" aria-live="off" dir="ltr">{formatTime(seconds)} / 05:00</span>
        {(phase === "recording" || phase === "paused") && <><button className="editor-button" onClick={() => { if (phase === "recording") { capture.current?.pause(); setPhase("paused"); latest.current.onPlayingChange(false); } else { capture.current?.resume(); setPhase("recording"); latest.current.onPlayingChange(true); } }}>{phase === "recording" ? (fa ? "مکث ضبط" : "Pause recording") : (fa ? "ادامهٔ ضبط" : "Resume recording")}</button><button className="editor-button editor-primary" onClick={() => { setPhase("processing"); latest.current.onPlayingChange(false); capture.current?.stop(); }}>{fa ? "پایان ضبط" : "Stop recording"}</button></>}
        {active && <button className="editor-button" onClick={cancel}>{fa ? "لغو ضبط" : "Cancel recording"}</button>}
      </div>
      {active && <p role="status">{phase === "permission" ? (fa ? "در انتظار دسترسی میکروفن…" : "Waiting for microphone permission…") : phase === "countdown" ? (fa ? `ضبط تا ${countdown} ثانیهٔ دیگر…` : `Recording starts in ${countdown}…`) : phase === "paused" ? (fa ? "ضبط و پیش‌نمایش موقتاً متوقف‌اند." : "Recording and preview are paused.") : phase === "processing" ? (fa ? "در حال آماده‌سازی برداشت…" : "Preparing the take…") : (fa ? "در حال ضبط گویندگی…" : "Recording voiceover…")}</p>}
      {error && <p className="editor-voice-error" role="alert">{errors[error][fa ? 0 : 1]}</p>}{message && <p className="editor-voice-message" role="status">{message}</p>}
      <p>{fa ? "هر برداشت حداکثر ۵ دقیقه / ۳۲ مگابایت است. برداشت‌های اضافه‌نشده فقط تا زمانی که این پروژه باز است نگه داشته می‌شوند. لایه‌های بیرون از پایان ویدیوی اصلی در خروجی پخش نمی‌شوند." : "Each take is limited to 5 minutes / 32 MB. Unadded takes stay only while this project is open. Layers past the main timeline's end are not included in the video export."}</p>
      <div className="editor-voice-takes">{currentTakes.map((take, index) => <article className="editor-voice-take" key={take.asset.id}><label>{fa ? "نام برداشت" : "Take name"}<input aria-label={`${fa ? "نام برداشت" : "Take name"} ${index + 1}`} maxLength={100} value={take.name} disabled={disabled || active} onChange={(event) => setTakes((items) => items.map((item) => item === take ? { ...item, name: event.target.value } : item))}/></label><div className="editor-voice-take-meta"><span>{fa ? "شروع در تایم‌لاین" : "Timeline start"} <b dir="ltr">{formatTime(take.start)}</b></span><span dir="ltr">{formatTime(take.asset.duration)} · {(take.asset.blob.size / 1024).toFixed(0)} KB</span></div><audio controls preload="metadata" src={take.url} aria-label={`${fa ? "پیش‌شنوی برداشت" : "Preview take"} ${take.name}`} ref={(element) => { if (element) audioElements.current.set(take.asset.id, element); else audioElements.current.delete(take.asset.id); }} onPlay={(event) => { latest.current.onPlayingChange(false); audioElements.current.forEach((audio) => { if (audio !== event.currentTarget) audio.pause(); }); }}/><div className="editor-voice-take-actions"><button className="editor-button editor-primary" disabled={disabled || active} onClick={() => addTake(take)}>{fa ? "افزودن برداشت به پروژه" : "Add take to project"}</button><button className="editor-button" disabled={disabled || active} onClick={() => removeTake(take)}>{fa ? "حذف برداشت موقت" : "Discard take"}</button></div></article>)}</div>
    </div>
  </details>;
}
