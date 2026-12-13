"use client";

import { useRef } from "react";
import { clipDuration, formatTime, type EditorProject, type OverlayClip } from "@/lib/editor/model";
import { EditorIcon } from "./editor-icons";
import { AudioControls } from "./audio-controls";
import { Waveform } from "./waveform";
import "./secondary-tracks.css";

export function SecondaryTracks({ project, fa, disabled, playhead, onChange, onImport }: {
  project: EditorProject;
  fa: boolean;
  disabled: boolean;
  playhead: number;
  onChange: (project: EditorProject) => void;
  onImport: (files: FileList | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const overlays = project.overlays || [];
  function update(clip: OverlayClip, patch: Partial<OverlayClip>) {
    const next = { ...clip, ...patch };
    const asset = project.assets.find((item) => item.id === clip.assetId);
    if (!asset || !Number.isFinite(next.start) || next.start < 0 || next.start > 86400 || !Number.isFinite(next.inPoint) || !Number.isFinite(next.outPoint) || next.inPoint < 0 || next.outPoint > asset.duration || next.outPoint - next.inPoint < 0.1 - 1e-9) return;
    onChange({ ...project, overlays: overlays.map((item) => item.id === clip.id ? next : item) });
  }
  function add(assetId: string) {
    const asset = project.assets.find((item) => item.id === assetId);
    if (!asset || overlays.length >= 12) return;
    const clip: OverlayClip = { id: crypto.randomUUID(), assetId, name: asset.name, start: playhead, inPoint: 0, outPoint: asset.duration, volume: 1, x: 0.64, y: 0.04, width: 0.32 };
    onChange({ ...project, overlays: [...overlays, clip] });
  }
  return <section className="editor-secondary" aria-labelledby="secondary-heading">
    <div className="editor-secondary-head"><div><h2 id="secondary-heading">{fa ? "لایه‌های صدا و تصویر" : "Audio & video layers"}</h2><p>{fa ? "لایه‌ها روی ویدیوی اصلی پخش می‌شوند؛ خروجی در پایان تایم‌لاین اصلی تمام می‌شود." : "Layers play over the main video. Export ends with the main timeline."}</p></div><button className="editor-button" disabled={disabled || overlays.length >= 12} onClick={() => input.current?.click()}><EditorIcon name="plus"/>{fa ? "افزودن فایل صدا" : "Import audio"}</button><input ref={input} hidden type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac" multiple onChange={(event) => { onImport(event.target.files); event.target.value = ""; }}/></div>
    <div className="editor-layer-add"><label htmlFor="layer-source">{fa ? "افزودن رسانه به‌عنوان لایه" : "Add project media as a layer"}</label><select id="layer-source" value="" disabled={disabled || !project.assets.length || overlays.length >= 12} onChange={(event) => add(event.target.value)}><option value="">{fa ? "انتخاب از رسانه‌ها…" : "Choose media…"}</option>{project.assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.kind === "audio" ? "♫ " : "▣ "}{asset.name}</option>)}</select><small>{fa ? "شروع از موقعیت نشانگر · حداکثر ۱۲ لایه" : "Starts at the playhead · up to 12 layers"}</small></div>
    {!overlays.length && <p className="editor-layer-empty">{fa ? "یک موسیقی یا صدای گوینده اضافه کن، یا ویدیویی را به‌صورت تصویر در تصویر قرار بده." : "Add music or a voiceover, or place a video as picture-in-picture."}</p>}
    <div className="editor-layers">{overlays.map((clip) => {
      const asset = project.assets.find((item) => item.id === clip.assetId);
      const isVideo = asset?.kind !== "audio";
      return <article className="editor-layer" key={clip.id} aria-label={`${fa ? "لایه" : "Layer"}: ${clip.name}`}><div className="editor-layer-title"><EditorIcon name={isVideo ? "film" : "play"}/><b>{clip.name}</b><span dir="ltr">{formatTime(clipDuration(clip))}</span><button className="editor-button editor-icon-only" disabled={disabled} aria-label={`${fa ? "حذف لایه" : "Remove layer"} ${clip.name}`} onClick={() => onChange({ ...project, overlays: overlays.filter((item) => item.id !== clip.id) })}><EditorIcon name="trash"/></button></div><div className="editor-layer-controls"><label>{fa ? "شروع روی تایم‌لاین (ثانیه)" : "Timeline start (s)"}<input aria-label={`${fa ? "شروع لایه" : "Layer start"} ${clip.name}`} type="number" dir="ltr" min={0} max={86400} step={0.1} value={Number(clip.start.toFixed(2))} disabled={disabled} onChange={(event) => { if (event.target.value !== "") update(clip, { start: Number(event.target.value) }); }}/></label><label>{fa ? "از فایل (ثانیه)" : "Source in (s)"}<input aria-label={`${fa ? "ابتدای لایه" : "Layer in"} ${clip.name}`} type="number" dir="ltr" min={0} max={clip.outPoint - 0.1} step={0.1} value={Number(clip.inPoint.toFixed(2))} disabled={disabled} onChange={(event) => { if (event.target.value !== "") update(clip, { inPoint: Number(event.target.value) }); }}/></label><label>{fa ? "تا فایل (ثانیه)" : "Source out (s)"}<input aria-label={`${fa ? "انتهای لایه" : "Layer out"} ${clip.name}`} type="number" dir="ltr" min={clip.inPoint + 0.1} max={asset?.duration} step={0.1} value={Number(clip.outPoint.toFixed(2))} disabled={disabled} onChange={(event) => { if (event.target.value !== "") update(clip, { outPoint: Number(event.target.value) }); }}/></label><label>{fa ? "صدا" : "Volume"}<input aria-label={`${fa ? "صدای لایه" : "Layer volume"} ${clip.name}`} type="range" dir="ltr" min={0} max={1} step={0.01} value={clip.volume} disabled={disabled} onChange={(event) => update(clip, { volume: Number(event.target.value) })}/><span>{Math.round(clip.volume * 100)}%</span></label>{isVideo && <><label>{fa ? "موقعیت افقی" : "Horizontal position"}<input aria-label={`${fa ? "موقعیت افقی لایه" : "Layer horizontal position"} ${clip.name}`} type="range" dir="ltr" min={0} max={1} step={0.01} value={clip.x ?? 0.64} disabled={disabled} onChange={(event) => update(clip, { x: Number(event.target.value) })}/></label><label>{fa ? "موقعیت عمودی" : "Vertical position"}<input aria-label={`${fa ? "موقعیت عمودی لایه" : "Layer vertical position"} ${clip.name}`} type="range" dir="ltr" min={0} max={1} step={0.01} value={clip.y ?? 0.04} disabled={disabled} onChange={(event) => update(clip, { y: Number(event.target.value) })}/></label><label>{fa ? "اندازهٔ تصویر" : "Picture size"}<input aria-label={`${fa ? "اندازهٔ لایه" : "Layer size"} ${clip.name}`} type="range" dir="ltr" min={0.05} max={1} step={0.01} value={clip.width ?? 0.32} disabled={disabled} onChange={(event) => update(clip, { width: Number(event.target.value) })}/></label></>}</div>{asset && <Waveform asset={asset} inPoint={clip.inPoint} outPoint={clip.outPoint} fa={fa}/>}<AudioControls clip={clip} fa={fa} disabled={disabled} onChange={(patch) => update(clip, patch)}/></article>;
    })}</div>
  </section>;
}
