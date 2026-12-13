"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { formatTime, timelineDuration, type EditorProject } from "@/lib/editor/model";
import { editMultitrackItem, multitrackBounds, multitrackRows, multitrackSnapPoints, type MultitrackItem, type MultitrackMode, type MultitrackTarget } from "@/lib/editor/multitrack";
import { snapTimelineTime } from "@/lib/editor/timeline-edit";
import "./multitrack-timeline.css";

type Props = { project: EditorProject; playhead: number; fa: boolean; disabled: boolean; snapping: boolean; onSeek: (time: number) => void; onChange: (project: EditorProject) => void };
type Gesture = { project: EditorProject; target: MultitrackTarget; mode: MultitrackMode; pointer: number; x: number; scale: number; moved: boolean; next: EditorProject };
type Draft = { source: EditorProject; project: EditorProject; id: string; snap?: number };

export function MultitrackTimeline({ project, playhead, fa, disabled, snapping, onSeek, onChange }: Props) {
  const track = useRef<HTMLDivElement>(null), gesture = useRef<Gesture | null>(null), suppressClick = useRef(false);
  const [draft, setDraft] = useState<Draft | null>(null), [announcement, setAnnouncement] = useState("");
  const hint = useId(), total = timelineDuration(project.clips);
  const current = draft?.source === project && !disabled ? draft : null;
  const rows = multitrackRows(current?.project || project);
  function label(item: MultitrackItem, kind: string) { return item.kind === "caption" ? `${fa ? "زیرنویس" : "Subtitle"} ${item.index + 1}` : `${kind === "audio" ? (fa ? "لایهٔ صدا" : "Audio layer") : (fa ? "لایهٔ ویدیو" : "Video layer")} ${item.index + 1}: ${item.name}`; }

  function begin(event: ReactPointerEvent<HTMLButtonElement>, item: MultitrackItem, mode: MultitrackMode) {
    const width = track.current?.getBoundingClientRect().width;
    if (disabled || !total || !width || event.button !== 0 || gesture.current) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Global listeners still finish the gesture. */ }
    gesture.current = { project, target: { kind: item.kind, id: item.id }, mode, pointer: event.pointerId, x: event.clientX, scale: width / total, moved: false, next: project };
  }
  const move = useEffectEvent((event: PointerEvent) => {
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointer || disabled || project !== active.project) return;
    const pixels = event.clientX - active.x;
    if (!active.moved && Math.abs(pixels) < 4) return;
    active.moved = true;
    let delta = pixels / active.scale, snap: number | undefined;
    const bounds = multitrackBounds(project, active.target);
    if (!bounds) return;
    if (snapping) {
      const points = multitrackSnapPoints(project, active.target, playhead), threshold = 8 / active.scale;
      const edges = active.mode === "move" ? [bounds.start, bounds.end] : [active.mode === "in" ? bounds.start : bounds.end];
      const candidates = edges.map((edge) => ({ edge, ...snapTimelineTime(edge + delta, points, threshold) })).filter((value) => value.snapped).sort((a, b) => Math.abs(a.time - a.edge - delta) - Math.abs(b.time - b.edge - delta) || a.time - b.time);
      if (candidates[0]) { delta = candidates[0].time - candidates[0].edge; snap = candidates[0].time; }
    }
    active.next = editMultitrackItem(project, active.target, active.mode, delta);
    const changed = multitrackBounds(active.next, active.target);
    if (snap !== undefined && (!changed || Math.min(Math.abs(changed.start - snap), Math.abs(changed.end - snap)) > .002)) snap = undefined;
    setDraft({ source: project, project: active.next, id: active.target.id, snap });
  });
  const finish = useEffectEvent((event: PointerEvent) => {
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointer) return;
    gesture.current = null; setDraft(null);
    if (!active.moved) return;
    suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 0);
    if (event.type === "pointercancel" || disabled || active.project !== project || active.next === project) return;
    onChange(active.next); setAnnouncement(fa ? "زمان لایه تنظیم شد." : "Track timing updated.");
  });
  const escape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== "Escape" || !gesture.current) return;
    event.preventDefault(); event.stopPropagation(); gesture.current = null; setDraft(null);
    suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 0);
    setAnnouncement(fa ? "حرکت لغو شد." : "Track gesture cancelled.");
  });
  useEffect(() => {
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", finish); window.addEventListener("pointercancel", finish); window.addEventListener("keydown", escape, true);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", finish); window.removeEventListener("pointercancel", finish); window.removeEventListener("keydown", escape, true); gesture.current = null; };
  }, []);
  function keyboard(event: KeyboardEvent<HTMLButtonElement>, item: MultitrackItem, mode: MultitrackMode) {
    if (disabled || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const next = editMultitrackItem(project, item, mode, (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 1 : .1));
    if (next !== project) { onChange(next); setAnnouncement(fa ? "زمان لایه تنظیم شد." : "Track timing updated."); }
  }
  return <div className="editor-multitrack" ref={track} role="group" aria-label={fa ? "تایم‌لاین چندلایه" : "Multitrack timeline"}>
    <p className="editor-multitrack-hint" id={hint} dir={fa ? "rtl" : "ltr"}>{fa ? "صدا، تصویر و زیرنویس: بدنه را برای حرکت و لبه را برای برش بکش. با تمرکز روی هرکدام ← و →؛ گام یک‌ثانیه‌ای Shift؛ لغو Esc. لایه‌ها طول خروجی را زیاد نمی‌کنند." : "Audio, video and subtitles: drag a body to move or an edge to trim. Focus any control and use ← / →; Shift moves 1 second; Esc cancels. Tracks stay within main playback."}</p>
    {!rows.length && <p className="editor-multitrack-empty" dir={fa ? "rtl" : "ltr"}>{fa ? "لایهٔ صدا یا تصویر و زیرنویس‌ها اینجا نمایش داده می‌شوند." : "Imported audio/video layers and subtitles appear here."}</p>}
    <div className="editor-multitrack-lanes">{rows.map((row, rowIndex) => <div className={`editor-multitrack-lane is-${row.kind}`} key={row.id}>
      <span className="editor-multitrack-label" dir="auto">{row.kind === "caption" ? `${fa ? "زیرنویس‌ها" : "Subtitles"} · ${rowIndex + 1}` : label(row.items[0], row.kind)}</span>
      {row.items.map((item) => {
        const name = label(item, row.kind), outside = item.start >= total;
        const left = total ? Math.min(99, item.start / total * 100) : 0, width = total ? Math.max(.5, (Math.min(total, item.end) - Math.min(total, item.start)) / total * 100) : .5;
        return <div className={`editor-multitrack-item ${current?.id === item.id ? "is-gesturing" : ""} ${outside ? "is-outside" : ""}`} key={`${item.kind}:${item.id}`} data-kind={item.kind} data-start={item.start.toFixed(3)} data-end={item.end.toFixed(3)} style={{ left: `${left}%`, width: `${Math.min(100 - left, width)}%` }}>
          <button type="button" className="editor-multitrack-handle is-in" disabled={disabled || !total} aria-label={`${fa ? "برش ابتدای" : "Trim start"} ${name}`} aria-describedby={hint} onPointerDown={(event) => begin(event, item, "in")} onKeyDown={(event) => keyboard(event, item, "in")}><span/></button>
          <button type="button" className="editor-multitrack-body" disabled={disabled || !total} aria-label={`${fa ? "حرکت" : "Move"} ${name}`} aria-describedby={hint} title={`${name} · ${formatTime(item.start)}–${formatTime(item.end)}`} onPointerDown={(event) => begin(event, item, "move")} onKeyDown={(event) => keyboard(event, item, "move")} onClick={() => { if (!suppressClick.current) onSeek(Math.min(total, item.start)); }}><span dir="auto">{item.name}</span><small>{outside ? (fa ? "خارج از پخش" : "Outside playback") : `${formatTime(item.start)}–${formatTime(item.end)}`}</small></button>
          <button type="button" className="editor-multitrack-handle is-out" disabled={disabled || !total} aria-label={`${fa ? "برش انتهای" : "Trim end"} ${name}`} aria-describedby={hint} onPointerDown={(event) => begin(event, item, "out")} onKeyDown={(event) => keyboard(event, item, "out")}><span/></button>
        </div>;
      })}
    </div>)}</div>
    {current?.snap !== undefined && total > 0 && <div className="editor-multitrack-snap" aria-hidden="true" style={{ left: `${current.snap / total * 100}%` }}/>}<span className="sr-only" role="status">{announcement}</span>
  </div>;
}
