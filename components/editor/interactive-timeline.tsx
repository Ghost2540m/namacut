"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { clipDuration, formatTime, timelineDuration, timelineEntries, type EditorProject, type MediaAsset, type TimelineClip } from "@/lib/editor/model";
import { reorderIndexAtTime, reorderTimelineClip, reorderTimelineClips, snapTimelineTime, timelineBoundaries, trimTimelineClip, type TrimEdge } from "@/lib/editor/timeline-edit";
import { MultitrackTimeline } from "./multitrack-timeline";
import { ClipFilmstrip } from "./clip-filmstrip";
import "./interactive-timeline.css";
import "./transition-controls.css";

export type InteractiveTimelineProps = {
  project: EditorProject;
  selectedId: string;
  playhead: number;
  zoom: number;
  fa: boolean;
  disabled: boolean;
  onSelect: (id: string) => void;
  onSeek: (time: number) => void;
  onChange: (project: EditorProject) => void;
  renderWaveform?: (asset: MediaAsset, clip: TimelineClip) => ReactNode;
};

type Gesture = {
  source: EditorProject;
  pointerId: number;
  id: string;
  mode: "reorder" | TrimEdge;
  x: number;
  pixelsPerSecond: number;
  start: number;
  center: number;
  sourceDuration: number;
  moved: boolean;
  clips: TimelineClip[];
};

type Draft = { source: EditorProject; clips: TimelineClip[]; id: string; mode: Gesture["mode"]; snap: number | null };

/** Pointer gestures stay local until release, so each gesture is one undo step. */
export function InteractiveTimeline({ project, selectedId, playhead, zoom, fa, disabled, onSelect, onSeek, onChange, renderWaveform }: InteractiveTimelineProps) {
  const [snapping, setSnapping] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>(selectedId ? [selectedId] : []);
  const selectedIdsRef = useRef(selectedIds);
  const gesture = useRef<Gesture | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const suppressClick = useRef(false);
  const selectionAnchor = useRef(selectedId);
  const expectedParentSelection = useRef("");
  const lastParentSelection = useRef(selectedId);
  const hintId = useId();
  const total = timelineDuration(project.clips);
  const timelineWidth = Math.max(650, total * zoom);
  const cuts = timelineBoundaries(project.clips);
  const currentDraft = draft?.source === project && !disabled ? draft : null;
  const clips = currentDraft?.clips || project.clips;

  function setSelection(ids: string[]) {
    selectedIdsRef.current = ids;
    setSelectedIds(ids);
  }

  function selectInParent(id: string) {
    expectedParentSelection.current = id;
    onSelect(id);
  }

  useEffect(() => {
    if (selectedId === lastParentSelection.current) return;
    lastParentSelection.current = selectedId;
    if (selectedId !== expectedParentSelection.current) {
      setSelection(selectedId ? [selectedId] : []);
      selectionAnchor.current = selectedId;
    }
    expectedParentSelection.current = "";
  }, [selectedId]);

  function points() { return [...cuts, ...(project.beatMarkers || []), Math.max(0, Math.min(total, playhead))]; }

  function begin(event: ReactPointerEvent<HTMLButtonElement>, clip: TimelineClip, mode: Gesture["mode"]) {
    if (disabled || event.button !== 0 || gesture.current || !total) return;
    const asset = project.assets.find((item) => item.id === clip.assetId);
    const bounds = track.current?.getBoundingClientRect();
    const index = project.clips.findIndex((item) => item.id === clip.id);
    if (!asset || !bounds || index < 0) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Window listeners also cover browsers without capture. */ }
    if (!selectedIdsRef.current.includes(clip.id)) setSelection([clip.id]);
    selectInParent(clip.id);
    gesture.current = {
      source: project, pointerId: event.pointerId, id: clip.id, mode, x: event.clientX,
      pixelsPerSecond: Math.max(1, bounds.width - 2) / total,
      start: cuts[index], center: cuts[index] + clipDuration(clip) / 2,
      sourceDuration: asset.duration, moved: false, clips: project.clips,
    };
    setDraft({ source: project, clips: project.clips, id: clip.id, mode, snap: null });
  }

  const move = useEffectEvent((event: PointerEvent) => {
    const current = gesture.current;
    if (!current || event.pointerId !== current.pointerId || current.source !== project || disabled) return;
    const deltaPixels = event.clientX - current.x;
    if (!current.moved && Math.abs(deltaPixels) < 4) return;
    current.moved = true;
    const delta = deltaPixels / current.pixelsPerSecond;
    let snap: number | null = null;
    if (current.mode === "reorder") {
      current.clips = reorderTimelineClip(project.clips, current.id, reorderIndexAtTime(project.clips, current.id, current.center + delta));
    } else {
      const original = project.clips.find((clip) => clip.id === current.id)!;
      const originalEdge = current.mode === "in" ? current.start : current.start + clipDuration(original);
      const result = snapping ? snapTimelineTime(originalEdge + delta, points(), 8 / current.pixelsPerSecond) : { time: originalEdge + delta, snapped: false };
      const next = trimTimelineClip(original, current.mode, result.time - originalEdge, current.sourceDuration);
      // A source/minimum bound can override the snap target; do not draw a false guide.
      const actualEdge = originalEdge + (current.mode === "in" ? clipDuration(original) - clipDuration(next) : clipDuration(next) - clipDuration(original));
      if (result.snapped && Math.abs(actualEdge - result.time) < 0.002) snap = result.time;
      current.clips = next === original ? project.clips : project.clips.map((clip) => clip.id === original.id ? next : clip);
    }
    setDraft({ source: project, clips: current.clips, id: current.id, mode: current.mode, snap });
  });

  const finish = useEffectEvent((event: PointerEvent) => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    gesture.current = null;
    setDraft(null);
    if (!current.moved) return;
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    if (event.type === "pointercancel" || disabled || current.source !== project || current.clips === project.clips) return;
    onChange({ ...project, clips: current.clips });
    const clip = current.clips.find((item) => item.id === current.id)!;
    setAnnouncement(current.mode === "reorder"
      ? (fa ? `ترتیب «${clip.name}» تغییر کرد.` : `Moved ${clip.name}.`)
      : (fa ? `زمان «${clip.name}» تنظیم شد: ${formatTime(clipDuration(clip))}` : `Trimmed ${clip.name} to ${formatTime(clipDuration(clip))}.`));
  });

  const cancel = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape" || !gesture.current) return;
    event.preventDefault(); event.stopPropagation();
    gesture.current = null; setDraft(null);
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    setAnnouncement(fa ? "جابه‌جایی لغو شد." : "Timeline gesture cancelled.");
  });

  useEffect(() => {
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("keydown", cancel, true);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("keydown", cancel, true);
      gesture.current = null;
    };
  }, []);

  function keyboardTrim(event: KeyboardEvent<HTMLButtonElement>, clip: TimelineClip, edge: TrimEdge) {
    if (disabled || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    const asset = project.assets.find((item) => item.id === clip.assetId);
    if (!asset) return;
    event.preventDefault(); event.stopPropagation();
    const next = trimTimelineClip(clip, edge, (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 1 : 0.1), asset.duration);
    onSelect(clip.id);
    if (next !== clip) onChange({ ...project, clips: project.clips.map((item) => item.id === clip.id ? next : item) });
  }

  function reorder(id: string, direction: -1 | 1) {
    if (disabled) return;
    const index = project.clips.findIndex((clip) => clip.id === id);
    const next = reorderTimelineClip(project.clips, id, index + direction);
    selectInParent(id);
    if (next !== project.clips) onChange({ ...project, clips: next });
  }

  function reorderSelection(direction: -1 | 1) {
    if (disabled) return;
    const ids = selectedIds.filter((id) => project.clips.some((clip) => clip.id === id));
    const chosen = ids.length ? ids : selectedId ? [selectedId] : [];
    if (!chosen.length) return;
    const next = reorderTimelineClips(project.clips, chosen, direction);
    if (next === project.clips) return;
    onChange({ ...project, clips: next });
    if (selectedId && chosen.includes(selectedId)) selectInParent(selectedId);
    setAnnouncement(fa ? String(chosen.length) + " کلیپ جابه‌جا شد." : "Moved " + chosen.length + " selected clip" + (chosen.length === 1 ? "" : "s") + ".");
  }

  function canReorderSelection(direction: -1 | 1) {
    const ids = selectedIds.filter((id) => project.clips.some((clip) => clip.id === id));
    return reorderTimelineClips(project.clips, ids.length ? ids : selectedId ? [selectedId] : [], direction) !== project.clips;
  }

  function select(clip: TimelineClip, event: MouseEvent<HTMLButtonElement>) {
    if (disabled || suppressClick.current) return;
    const index = project.clips.findIndex((item) => item.id === clip.id);
    let next: string[];
    if (event.shiftKey && selectionAnchor.current) {
      const anchor = project.clips.findIndex((item) => item.id === selectionAnchor.current);
      const from = anchor < 0 ? index : Math.min(anchor, index), to = anchor < 0 ? index : Math.max(anchor, index);
      next = project.clips.slice(from, to + 1).map((item) => item.id);
    } else if (event.ctrlKey || event.metaKey) {
      const current = selectedIdsRef.current;
      next = current.includes(clip.id) ? current.filter((id) => id !== clip.id) : [...current, clip.id];
      selectionAnchor.current = clip.id;
    } else {
      next = [clip.id];
      selectionAnchor.current = clip.id;
    }
    setSelection(next);
    const active = next.includes(clip.id) ? clip.id : next[next.length - 1] || clip.id;
    selectInParent(active);
    if (!(event.shiftKey || event.ctrlKey || event.metaKey)) onSeek(cuts[index] || 0);
    setAnnouncement(fa ? String(next.length) + " کلیپ انتخاب شد." : String(next.length) + " clip" + (next.length === 1 ? "" : "s") + " selected.");
  }

  function scrub(value: number) {
    const pixelsPerSecond = (track.current?.getBoundingClientRect().width || timelineWidth) / (total || 1);
    const result = snapping ? snapTimelineTime(value, [...cuts, ...(project.beatMarkers || [])], 8 / pixelsPerSecond) : { time: value };
    onSeek(Math.max(0, Math.min(total, result.time)));
  }

  function keyboardSeek(event: KeyboardEvent<HTMLInputElement>) {
    const step = event.shiftKey ? 1 : 0.1;
    const changes: Record<string, number> = { ArrowLeft: playhead - step, ArrowRight: playhead + step, PageDown: playhead - 1, PageUp: playhead + 1, Home: 0, End: total };
    if (disabled || !(event.key in changes)) return;
    // A small keyboard step must be able to leave a magnetic boundary.
    event.preventDefault();
    onSeek(Math.max(0, Math.min(total, changes[event.key])));
  }

  const validSelectedIds = selectedIds.filter((id) => project.clips.some((clip) => clip.id === id));
  const selectionCount = validSelectedIds.length || (selectedId ? 1 : 0);

  return <div className="nc-interactive-timeline">
    <div className="editor-interactive-options" dir={fa ? "rtl" : "ltr"}>
      <button type="button" className={`editor-button editor-snap-toggle ${snapping ? "is-active" : ""}`} aria-pressed={snapping} disabled={disabled} onClick={() => setSnapping((value) => !value)}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M5 3v10a7 7 0 0 0 14 0V3h-5v10a2 2 0 0 1-4 0V3Z"/><path d="M5 8h5m4 0h5"/></svg>
        {fa ? "چسبندگی مغناطیسی" : "Magnetic snapping"}<span>{snapping ? (fa ? "روشن" : "On") : (fa ? "خاموش" : "Off")}</span>
      </button>
      <p id={hintId}>{fa ? "کلیک: انتخاب · Shift+کلیک: انتخاب بازه · Ctrl/⌘+کلیک: افزودن یا برداشتن کلیپ. کلیپ را بکش؛ لبه‌ها را برای کوتاه‌کردن بکش. روی لبه: ← و →؛ گام بزرگ‌تر: Shift. لغو: Esc." : "Click to select; Shift-click selects a range; Ctrl/⌘-click toggles a clip. Drag clips to reorder and edges to trim. Focus an edge and use ← / →; Shift for 1-second steps. Esc cancels."}</p>
      <div className="editor-timeline-move-buttons">
        <span className="editor-selection-count" role="status">{fa ? String(selectionCount) + " انتخاب" : String(selectionCount) + " selected"}</span>
        <button className="editor-button" type="button" disabled={disabled || !canReorderSelection(-1)} onClick={() => reorderSelection(-1)} aria-label={fa ? "جابه‌جایی کلیپ‌های انتخاب‌شده به قبل" : "Move selected clips earlier"}>← {fa ? "زودتر" : "Earlier"}</button>
        <button className="editor-button" type="button" disabled={disabled || !canReorderSelection(1)} onClick={() => reorderSelection(1)} aria-label={fa ? "جابه‌جایی کلیپ‌های انتخاب‌شده به بعد" : "Move selected clips later"}>{fa ? "دیرتر" : "Later"} →</button>
      </div>
    </div>
    <div className="editor-timeline-scroll" dir="ltr">
      <div className="editor-timeline-inner" style={{ width: timelineWidth }}>
        <div className="editor-ruler" aria-hidden="true">{Array.from({ length: 11 }, (_, index) => <span key={index}>{formatTime(total * index / 10)}</span>)}</div>
        {(project.beatMarkers || []).filter((time) => time <= total).map((time) => <div key={time} className="editor-beat-marker" style={{ left: `${time / (total || 1) * 100}%` }} aria-hidden="true"/>)}
        <input className="editor-scrubber" type="range" min={0} max={total || 1} step={0.01} value={Math.max(0, Math.min(playhead, total))} aria-label={fa ? "موقعیت پخش" : "Playhead"} aria-valuetext={formatTime(playhead)} disabled={!total || disabled} onChange={(event) => scrub(Number(event.target.value))} onKeyDown={keyboardSeek}/>
        <div className="editor-track" ref={track} role="group" aria-label={fa ? "کلیپ‌های تایم‌لاین" : "Timeline clips"}>
          {clips.length ? timelineEntries(clips).map(({ clip, start, overlap }) => {
            const asset = project.assets.find((item) => item.id === clip.assetId);
            const moving = currentDraft?.id === clip.id;
            const trimming = moving && currentDraft.mode !== "reorder";
            return <div className={`editor-timeline-clip ${selectedId === clip.id ? "is-selected" : ""} ${moving ? "is-gesturing" : ""} ${trimming ? "is-trimming" : ""}`} key={clip.id} style={{ width: `${clipDuration(clip) / (total || 1) * 100}%`, marginLeft: start > 0 ? `-${(timelineEntries(clips)[clips.indexOf(clip) - 1]?.overlap || 0) / (total || 1) * 100}%` : undefined, backgroundImage: asset?.thumbnail ? `linear-gradient(0deg,rgba(38,27,63,.94),rgba(38,27,63,.45)),url(${asset.thumbnail})` : undefined }}>
              {asset && <ClipFilmstrip asset={asset} clip={clip}/>}
              <button type="button" className="editor-trim-handle is-in" disabled={disabled} aria-label={`${fa ? "کوتاه‌کردن ابتدای" : "Trim start"} ${clip.name}`} aria-describedby={hintId} title={fa ? "ابتدای کلیپ؛ با کشیدن یا کلیدهای چپ و راست" : "Trim start; drag or use Left/Right arrows"} onPointerDown={(event) => begin(event, clip, "in")} onKeyDown={(event) => keyboardTrim(event, clip, "in")}><span aria-hidden="true"/></button>
              <button type="button" className="editor-timeline-clip-body" disabled={disabled} aria-pressed={selectedId === clip.id} aria-label={`${clip.name}, ${formatTime(clipDuration(clip))}`} aria-describedby={hintId} onPointerDown={(event) => begin(event, clip, "reorder")} onClick={() => select(clip)} onKeyDown={(event) => {
                if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { event.preventDefault(); event.stopPropagation(); reorder(clip.id, event.key === "ArrowLeft" ? -1 : 1); }
              }}><span>{clip.name}</span>{asset && renderWaveform && <div className="editor-clip-waveform" aria-hidden="true">{renderWaveform(asset, clip)}</div>}<small dir="ltr">{formatTime(clipDuration(clip))}</small></button>
              <button type="button" className="editor-trim-handle is-out" disabled={disabled} aria-label={`${fa ? "کوتاه‌کردن انتهای" : "Trim end"} ${clip.name}`} aria-describedby={hintId} title={fa ? "انتهای کلیپ؛ با کشیدن یا کلیدهای چپ و راست" : "Trim end; drag or use Left/Right arrows"} onPointerDown={(event) => begin(event, clip, "out")} onKeyDown={(event) => keyboardTrim(event, clip, "out")}><span aria-hidden="true"/></button>
              {overlap > 0 && <div className="editor-transition-region" style={{ right: 0, width: `${overlap / clipDuration(clip) * 100}%` }}><span>{clip.transition?.type} · {overlap.toFixed(2)}s</span></div>}{trimming && <span className="editor-trim-badge" aria-hidden="true" dir="ltr">{clip.inPoint.toFixed(2)} – {clip.outPoint.toFixed(2)}</span>}
            </div>;
          }) : <div className="editor-track-empty">{fa ? "ویدیو را وارد کن؛ کلیپ‌ها اینجا قرار می‌گیرند." : "Import a video to start your timeline."}</div>}
        </div>
        <MultitrackTimeline project={project} playhead={playhead} fa={fa} disabled={disabled} snapping={snapping} onSeek={onSeek} onChange={onChange}/>
        {total > 0 && <div className="editor-playhead-marker" style={{ left: `${Math.max(0, Math.min(playhead / total, 1)) * 100}%` }}/>}
        {currentDraft?.snap !== null && currentDraft?.snap !== undefined && total > 0 && <div className="editor-snap-guide" style={{ left: `${currentDraft.snap / total * 100}%` }} aria-hidden="true"><span>{formatTime(currentDraft.snap)}</span></div>}
      </div>
    </div>
    <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
  </div>;
}
