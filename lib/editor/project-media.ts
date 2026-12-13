import type { EditorProject } from "./model";

export function unusedMedia(project: EditorProject) {
  const used = new Set([...project.clips, ...(project.overlays || [])].map((clip) => clip.assetId));
  return project.assets.filter((asset) => !used.has(asset.id));
}

/** Only unreferenced source assets are removed; timed edits and branding survive. */
export function removeUnusedMedia(project: EditorProject): EditorProject {
  const unused = new Set(unusedMedia(project).map((asset) => asset.id));
  return unused.size ? { ...project, assets: project.assets.filter((asset) => !unused.has(asset.id)) } : project;
}
