import { isValidProject, type EditorProject } from "./model";
import { openEditorDatabase, requestValue, transactionDone } from "./local-db";

export type ProjectRevision = { id: string; projectId: string; name: string; createdAt: number; snapshotUpdatedAt: number; automatic: boolean; mediaBytes: number };
export const MAX_REVISIONS = 12;
export const CHECKPOINT_INTERVAL = 5 * 60 * 1000;
const queues = new Map<string, Promise<void>>();
const warnings = new Map<string, boolean>();
const open = () => openEditorDatabase("namacut-project-versions", (db) => {
  db.createObjectStore("snapshots", { keyPath: "id" });
  db.createObjectStore("versions", { keyPath: "id" }).createIndex("projectId", "projectId");
});

export function versionsToRemove(items: ProjectRevision[], keep = MAX_REVISIONS): string[] {
  return [...items].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id)).slice(keep).map((item) => item.id);
}

export function checkpointDue(items: ProjectRevision[], project: EditorProject, now: number) {
  const newest = [...items].sort((a, b) => b.createdAt - a.createdAt)[0];
  return Boolean(project.clips.length || project.overlays?.length) && (!newest || newest.snapshotUpdatedAt !== project.updatedAt && now - newest.createdAt >= CHECKPOINT_INTERVAL);
}

export function hasRevisionWarning(projectId: string) { return warnings.get(projectId) || false; }

export async function listRevisions(projectId: string): Promise<ProjectRevision[]> {
  const db = await open();
  try {
    const items = await requestValue<ProjectRevision[]>(db.transaction("versions", "readonly").objectStore("versions").index("projectId").getAll(projectId));
    return items.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  } finally { db.close(); }
}

export async function saveRevision(project: EditorProject, name: string, automatic = false): Promise<ProjectRevision> {
  if (!isValidProject(project) || !name.trim() || name.trim().length > 60) throw new Error("invalid-revision");
  const revision: ProjectRevision = { id: crypto.randomUUID(), projectId: project.id, name: name.trim(), createdAt: Date.now(), snapshotUpdatedAt: project.updatedAt, automatic, mediaBytes: project.assets.reduce((sum, asset) => sum + asset.blob.size, 0) };
  const db = await open();
  try {
    const tx = db.transaction(["versions", "snapshots"], "readwrite"), done = transactionDone(tx);
    const versions = tx.objectStore("versions"), snapshots = tx.objectStore("snapshots");
    versions.put(revision); snapshots.put({ id: revision.id, project: structuredClone(project) });
    const items = versions.index("projectId").getAll(project.id);
    items.onsuccess = () => { for (const id of versionsToRemove(items.result)) { versions.delete(id); snapshots.delete(id); } };
    await done; warnings.delete(project.id); return revision;
  } finally { db.close(); }
}

export async function loadRevision(id: string, projectId: string): Promise<EditorProject> {
  const db = await open();
  try {
    const tx = db.transaction(["versions", "snapshots"], "readonly");
    const metaRequest = tx.objectStore("versions").get(id), snapshotRequest = tx.objectStore("snapshots").get(id);
    const [meta, saved] = await Promise.all([requestValue<ProjectRevision | undefined>(metaRequest), requestValue<{ id: string; project: EditorProject } | undefined>(snapshotRequest)]);
    if (meta?.projectId !== projectId || !saved || !isValidProject(saved.project) || saved.project.id !== projectId) throw new Error("invalid-revision");
    return { ...saved.project, updatedAt: Date.now() };
  } finally { db.close(); }
}

export async function deleteRevision(id: string, projectId: string) {
  const db = await open();
  try {
    const tx = db.transaction(["versions", "snapshots"], "readwrite"), done = transactionDone(tx);
    const store = tx.objectStore("versions"), request = store.get(id);
    request.onsuccess = () => { if (request.result?.projectId === projectId) { store.delete(id); tx.objectStore("snapshots").delete(id); } };
    await done;
  } finally { db.close(); }
}

export async function deleteProjectRevisions(projectId: string) {
  // A primary save may still be finishing its automatic checkpoint. Delete the
  // snapshots together, after that checkpoint, so its media cannot be orphaned.
  await queues.get(projectId);
  const db = await open();
  try {
    const tx = db.transaction(["versions", "snapshots"], "readwrite"), done = transactionDone(tx);
    const versions = tx.objectStore("versions"), snapshots = tx.objectStore("snapshots");
    const request = versions.index("projectId").getAllKeys(projectId);
    request.onsuccess = () => { for (const id of request.result) { versions.delete(id); snapshots.delete(id); } };
    await done; warnings.delete(projectId);
  } finally { db.close(); }
}

/** History failures must never turn a successful primary autosave into a failure. */
export function maybeCheckpoint(project: EditorProject): Promise<void> {
  const previous = queues.get(project.id) || Promise.resolve();
  const job = previous.catch(() => {}).then(async () => {
    try { if (checkpointDue(await listRevisions(project.id), project, Date.now())) await saveRevision(project, "Automatic checkpoint", true); }
    catch { warnings.set(project.id, true); }
  });
  queues.set(project.id, job);
  void job.then(() => { if (queues.get(project.id) === job) queues.delete(project.id); });
  return job;
}
