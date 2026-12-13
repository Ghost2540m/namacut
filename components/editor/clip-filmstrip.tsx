"use client";

import { useEffect, useRef, useState } from "react";
import type { MediaAsset, TimelineClip } from "@/lib/editor/model";

const filmstripCache = new WeakMap<Blob, Map<string, Promise<string[]>>>();
const FRAME_COUNT = 6;
const MIN_FILMSTRIP_WIDTH = 150;

function waitFor(video: HTMLVideoElement, event: "loadedmetadata" | "seeked") {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); video.removeEventListener(event, done); video.removeEventListener("error", failed); };
    const done = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error("preview-frame-unavailable")); };
    const timer = setTimeout(() => { cleanup(); reject(new Error("preview-frame-timeout")); }, 8000);
    video.addEventListener(event, done, { once: true });
    video.addEventListener("error", failed, { once: true });
  });
}

async function captureFrames(asset: MediaAsset, clip: TimelineClip): Promise<string[]> {
  let byRange = filmstripCache.get(asset.blob);
  if (!byRange) { byRange = new Map(); filmstripCache.set(asset.blob, byRange); }
  const freeze = clip.playback?.freeze;
  const start = freeze ? freeze.at : clip.inPoint;
  const end = freeze ? freeze.at : clip.outPoint;
  const key = `${start.toFixed(3)}:${end.toFixed(3)}`;
  const cached = byRange.get(key);
  if (cached) return cached;

  const task = (async () => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(asset.blob);
    video.preload = "auto"; video.muted = true; video.playsInline = true;
    try {
      const metadata = waitFor(video, "loadedmetadata");
      video.src = url;
      await metadata;
      if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration)) return [];
      const width = 120, height = Math.max(1, Math.round(width * video.videoHeight / video.videoWidth));
      const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) return [];
      const low = Math.max(0, Math.min(start, video.duration));
      const high = Math.max(low, Math.min(end, video.duration));
      const frames: string[] = [];
      for (let index = 0; index < FRAME_COUNT; index++) {
        const fraction = (index + 0.5) / FRAME_COUNT;
        const time = Math.min(Math.max(0, video.duration - 0.04), low + (high - low) * fraction);
        if (Math.abs(video.currentTime - time) > 0.015 || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          const seek = waitFor(video, "seeked");
          video.currentTime = time;
          await seek;
        }
        context.drawImage(video, 0, 0, width, height);
        frames.push(canvas.toDataURL("image/jpeg", 0.48));
      }
      return frames;
    } finally {
      video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url);
    }
  })();
  byRange.set(key, task);
  try {
    const frames = await task;
    if (!frames.length) byRange.delete(key);
    return frames;
  } catch {
    byRange.delete(key);
    return [];
  }
}

/** Capture a compact, local-only filmstrip when a clip is visible and wide enough. */
export function ClipFilmstrip({ asset, clip }: { asset: MediaAsset; clip: TimelineClip }) {
  const frame = useRef<HTMLDivElement>(null);
  const [frames, setFrames] = useState<string[]>([]);
  const start = clip.inPoint, end = clip.outPoint, frozenAt = clip.playback?.freeze?.at;

  useEffect(() => {
    const element = frame.current;
    if (!element || asset.kind === "audio") return;
    setFrames([]);
    let alive = true, visible = false, wideEnough = false, started = false;
    const maybeCapture = () => {
      if (!alive || started || !visible || !wideEnough) return;
      started = true;
      void captureFrames(asset, { ...clip, inPoint: start, outPoint: end, playback: frozenAt === undefined ? clip.playback : { freeze: { at: frozenAt, duration: Math.max(0.1, end - start) } } }).then((result) => { if (alive) setFrames(result); });
    };
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(([entry]) => {
      wideEnough = entry.contentRect.width >= MIN_FILMSTRIP_WIDTH;
      maybeCapture();
    }) : undefined;
    resize?.observe(element);
    wideEnough = element.getBoundingClientRect().width >= MIN_FILMSTRIP_WIDTH;
    const intersect = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      maybeCapture();
    }, { threshold: 0.01 }) : undefined;
    if (intersect) intersect.observe(element); else visible = true;
    maybeCapture();
    return () => { alive = false; resize?.disconnect(); intersect?.disconnect(); };
  }, [asset, clip, start, end, frozenAt]);

  return <div ref={frame} className="editor-clip-filmstrip" aria-hidden="true" data-frame-count={frames.length || undefined}>{frames.map((src, index) => <span key={`${index}:${src}`} style={{ backgroundImage: `url("${src}")` }}/>)}</div>;
}
