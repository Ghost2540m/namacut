import { transitionAtTime, type ClipTransition, type TimelineClip } from "./model";

export function transitionWeights(type: ClipTransition["type"], progress: number) {
  const p = Math.max(0, Math.min(1, progress));
  return type === "dip-black" ? { outgoing: Math.max(0, 1 - p * 2), incoming: Math.max(0, p * 2 - 1) } : { outgoing: 1 - p, incoming: p };
}

export function getTransitionBaseGain(clips: readonly TimelineClip[], time: number) {
  const transition = transitionAtTime(clips, time);
  return transition ? transitionWeights(transition.type, transition.progress).outgoing : 1;
}

/** Base frame is already painted. Composite the second decoded picture over it. */
export function drawTransition(context: CanvasRenderingContext2D, incoming: CanvasImageSource, type: ClipTransition["type"], progress: number, width: number, height: number, scratch: HTMLCanvasElement) {
  const p = Math.max(0, Math.min(1, progress));
  context.save(); context.filter = "none"; context.globalAlpha = 1;
  try {
    if (type === "slide-left") {
      if (scratch.width !== width) scratch.width = width;
      if (scratch.height !== height) scratch.height = height;
      const copy = scratch.getContext("2d");
      if (!copy) return;
      copy.drawImage(context.canvas, 0, 0);
      context.fillStyle = "#000000"; context.fillRect(0, 0, width, height);
      context.drawImage(scratch, -p * width, 0, width, height);
      context.drawImage(incoming, (1 - p) * width, 0, width, height);
    } else if (type === "dip-black") {
      context.fillStyle = "#000000"; context.globalAlpha = Math.min(1, p * 2); context.fillRect(0, 0, width, height);
      if (p > .5) { context.globalAlpha = p * 2 - 1; context.drawImage(incoming, 0, 0, width, height); }
    } else { context.globalAlpha = p; context.drawImage(incoming, 0, 0, width, height); }
  } finally { context.restore(); }
}
