"use client";

import { useEffect, useState } from "react";
import type { MediaAsset } from "@/lib/editor/model";
import type { AudioAnalysis } from "@/lib/editor/audio";
import { analyzeAudio } from "@/lib/editor/audio-analysis";
import "./audio-controls.css";

export function Waveform({ asset, inPoint = 0, outPoint, fa, className = "" }: {
  asset: MediaAsset;
  inPoint?: number;
  outPoint?: number;
  fa: boolean;
  className?: string;
}) {
  const [result, setResult] = useState<{ blob: Blob; analysis: AudioAnalysis | null } | null>(null);
  useEffect(() => {
    let current = true;
    void analyzeAudio(asset).then((analysis) => { if (current) setResult({ blob: asset.blob, analysis }); });
    return () => { current = false; };
  }, [asset]);
  const loaded = result?.blob === asset.blob;
  const analysis = loaded ? result.analysis : null;
  if (!loaded || !analysis?.peaks.length) return <div className={`editor-waveform editor-waveform-empty ${className}`} role="status">{!loaded ? (fa ? "در حال تحلیل موج صدا…" : "Analyzing audio waveform…") : (fa ? "موج صدا برای این فایل در دسترس نیست؛ پخش و خروجی همچنان ممکن است." : "Waveform unavailable for this file. Playback and export can still work.")}</div>;
  const start = Math.max(0, Math.min(analysis.duration, inPoint));
  const end = Math.max(start, Math.min(analysis.duration, outPoint ?? analysis.duration));
  const first = Math.floor(start / analysis.duration * analysis.peaks.length);
  const last = Math.max(first + 1, Math.ceil(end / analysis.duration * analysis.peaks.length));
  const peaks = analysis.peaks.slice(first, last);
  const bars = Math.min(128, peaks.length);
  const path = Array.from({ length: bars }, (_, index) => {
    const from = Math.floor(index / bars * peaks.length);
    const to = Math.max(from + 1, Math.ceil((index + 1) / bars * peaks.length));
    let peak = 0;
    for (let sample = from; sample < to; sample++) peak = Math.max(peak, peaks[sample] || 0);
    const height = Math.min(21, peak * 21);
    const x = (index + 0.5) / bars * 512;
    return `M${x.toFixed(2)},${(22 - height).toFixed(2)}V${(22 + height).toFixed(2)}`;
  }).join("");
  return <div className={`editor-waveform ${className}`}><svg viewBox="0 0 512 44" preserveAspectRatio="none" role="img" aria-label={`${fa ? "موج صدای" : "Audio waveform for"} ${asset.name}`}><line x1="0" y1="22" x2="512" y2="22" stroke="currentColor" opacity=".2"/><path d={path} fill="none"/></svg></div>;
}
