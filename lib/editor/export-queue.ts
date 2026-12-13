import { isValidClipFraming, isValidProject, isValidProjectFrame, type ClipFraming, type EditorProject, type MediaAsset, type ProjectFrame } from "./model";
import type { ExportFormat } from "./export-video";

export const MAX_EXPORT_JOBS = 6;
export type ExportVariant = { aspect: NonNullable<ProjectFrame["aspect"]>; fit: NonNullable<ProjectFrame["fit"]>; resolution: 720 | 1080; format: ExportFormat; framing?: ClipFraming };
export type PersistedExportAsset = Pick<MediaAsset, "id" | "name" | "duration" | "width" | "height" | "type" | "kind"> & { sourceSize: number };
export type PersistedExportSnapshot = Omit<EditorProject, "assets"> & { assets: PersistedExportAsset[] };

/** Keep edits and media identity in IndexedDB without duplicating project media Blobs. */
export function makePersistableExportSnapshot(snapshot: EditorProject): PersistedExportSnapshot {
  if (!isValidProject(snapshot)) throw new Error("invalid-export-snapshot");
  return { ...structuredClone(snapshot), assets: snapshot.assets.map(({ blob, thumbnail: _thumbnail, ...asset }) => ({ ...asset, sourceSize: blob.size })) };
}

/** Reattach the current local project's original source Blobs to a saved export snapshot. */
export function restoreExportSnapshotMedia(snapshot: PersistedExportSnapshot, assets: readonly MediaAsset[]): EditorProject | null {
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.assets)) return null;
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const restoredAssets = snapshot.assets.map((saved) => {
    const current = byId.get(saved.id);
    if (!current || current.blob.size <= 0 || current.blob.size !== saved.sourceSize || current.type !== saved.type || current.kind !== saved.kind || Math.abs(current.duration - saved.duration) > 0.001 || current.width !== saved.width || current.height !== saved.height || current.name !== saved.name) return null;
    return { ...saved, blob: current.blob, thumbnail: current.thumbnail };
  });
  if (restoredAssets.some((asset) => asset === null)) return null;
  const { assets: _savedAssets, ...project } = snapshot;
  const restored = { ...project, assets: restoredAssets } as EditorProject;
  return isValidProject(restored) ? restored : null;
}

/** Capture edits at enqueue time; Blob storage remains shared and sources stay original. */
export function createExportVariant(project: EditorProject, options: ExportVariant): EditorProject {
  if (!isValidProject(project) || !project.clips.length || !isValidProjectFrame(options) ||
    !["source", "16:9", "9:16", "1:1"].includes(options.aspect) || !["contain", "cover"].includes(options.fit) ||
    ![720, 1080].includes(options.resolution) || !["webm", "mp4"].includes(options.format) ||
    options.framing !== undefined && !isValidClipFraming(options.framing)) throw new Error("invalid-export-variant");
  const snapshot = structuredClone(project);
  snapshot.frame = { aspect: options.aspect, fit: options.fit };
  if (options.framing) snapshot.clips = snapshot.clips.map((clip) => ({ ...clip, framing: { ...options.framing }, motion: clip.motion && { ...clip.motion, picture: clip.motion.picture?.map(({ time, opacity, easing }) => ({ time, opacity, easing })) } }));
  return snapshot;
}

export function exportVariantFilename(name: string, options: ExportVariant, sequence: number) {
  const base = name.replace(/[^\p{L}\p{N}_ -]/gu, "").trim().slice(0, 80) || "namacut";
  return `${base}-${options.aspect.replace(":", "x")}-${options.resolution}p-${sequence}.${options.format}`;
}
