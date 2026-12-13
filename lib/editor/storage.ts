import { isValidProject, timelineDuration, type EditorProject } from "./model";
import { deleteProjectRevisions, maybeCheckpoint } from "./revisions";
import { deleteProjectProxies } from "./proxy-storage";

export type ProjectSummary = {
  id: string;
  name: string;
  updatedAt: number;
  clipCount: number;
  duration: number;
  mediaBytes: number;
};

const DATABASE_NAME = "namacut-local-editor";
const DATABASE_VERSION = 2;
const ACTIVE_PROJECT_KEY = "active-project";

function assertProjectId(id: string) {
  if (typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)) throw new Error("invalid-project-id");
}

function summarizeProject(project: EditorProject): ProjectSummary {
  return {
    id: project.id,
    name: project.name,
    updatedAt: Number.isFinite(project.updatedAt) && project.updatedAt >= 0 && project.updatedAt <= 8.64e15 ? project.updatedAt : 0,
    clipCount: project.clips.length + (project.overlays?.length || 0),
    duration: timelineDuration(project.clips),
    mediaBytes: project.assets.reduce((bytes, asset) => bytes + asset.blob.size, 0),
  };
}

function validSummary(value: unknown): value is ProjectSummary {
  if (!value || typeof value !== "object") return false;
  const summary = value as ProjectSummary;
  return typeof summary.id === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(summary.id) &&
    typeof summary.name === "string" && Number.isFinite(summary.updatedAt) && summary.updatedAt >= 0 && summary.updatedAt <= 8.64e15 &&
    Number.isSafeInteger(summary.clipCount) && summary.clipCount >= 0 && Number.isFinite(summary.duration) && summary.duration >= 0 &&
    Number.isSafeInteger(summary.mediaBytes) && summary.mediaBytes >= 0;
}

function sortSummaries(summaries: ProjectSummary[]) {
  return summaries.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error("storage-unavailable")); return; }
    let cancelled = false;
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      const transaction = request.transaction!;
      const projects = db.objectStoreNames.contains("projects")
        ? transaction.objectStore("projects")
        : db.createObjectStore("projects", { keyPath: "id" });
      const summaries = db.objectStoreNames.contains("summaries")
        ? transaction.objectStore("summaries")
        : db.createObjectStore("summaries", { keyPath: "id" });
      const metadata = db.objectStoreNames.contains("metadata")
        ? transaction.objectStore("metadata")
        : db.createObjectStore("metadata", { keyPath: "key" });
      // Copy only small summaries; the legacy project and its media are untouched.
      const cursor = projects.openCursor();
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) return;
        if (isValidProject(item.value)) summaries.put(summarizeProject(item.value));
        // Preserve the legacy selection even if that record needs manual recovery.
        if (item.key === "current") metadata.put({ key: ACTIVE_PROJECT_KEY, value: "current" });
        item.continue();
      };
    };
    request.onerror = () => reject(request.error || new Error("storage-unavailable"));
    request.onblocked = () => { cancelled = true; reject(new Error("storage-blocked")); };
    request.onsuccess = () => {
      const db = request.result;
      if (cancelled) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

/** Omitting id restores the selected project. Legacy 'current' remains supported. */
export async function loadProject(id?: string): Promise<EditorProject | null> {
  if (id !== undefined) assertProjectId(id);
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(["projects", "metadata", "summaries"], "readonly");
      const projects = transaction.objectStore("projects");
      transaction.onabort = () => reject(transaction.error || new Error("storage-failed"));
      transaction.onerror = () => reject(transaction.error || new Error("storage-failed"));
      function readProject(projectId: string) {
        const request = projects.get(projectId);
        request.onsuccess = () => {
          if (request.result === undefined) resolve(null);
          else if (isValidProject(request.result)) resolve(request.result);
          else reject(new Error("invalid-saved-project"));
        };
        request.onerror = () => reject(request.error);
      }
      if (id !== undefined) { readProject(id); return; }
      const active = transaction.objectStore("metadata").get(ACTIVE_PROJECT_KEY);
      active.onerror = () => reject(active.error);
      active.onsuccess = () => {
        if (active.result !== undefined) {
          if (active.result.value === null) { resolve(null); return; }
          if (typeof active.result.value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(active.result.value)) { reject(new Error("invalid-project-selection")); return; }
          readProject(active.result.value);
          return;
        }
        const legacy = projects.get("current");
        legacy.onerror = () => reject(legacy.error);
        legacy.onsuccess = () => {
          if (legacy.result !== undefined) {
            if (isValidProject(legacy.result)) resolve(legacy.result);
            else reject(new Error("invalid-saved-project"));
            return;
          }
          const summaries = transaction.objectStore("summaries").getAll();
          summaries.onerror = () => reject(summaries.error);
          summaries.onsuccess = () => {
            const mostRecent = sortSummaries(summaries.result.filter(validSummary))[0];
            if (mostRecent) readProject(mostRecent.id);
            else resolve(null);
          };
        };
      };
    });
  } finally { db.close(); }
}

/** Saving is independent from selection, so a delayed autosave cannot select an old project. */
export async function saveProject(project: EditorProject): Promise<void> {
  if (!isValidProject(project)) throw new Error("invalid-project");
  assertProjectId(project.id);
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(["projects", "summaries"], "readwrite");
      transaction.objectStore("projects").put(project);
      transaction.objectStore("summaries").put(summarizeProject(project));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("storage-failed"));
      transaction.onabort = () => reject(transaction.error || new Error("storage-failed"));
    });
  } finally { db.close(); }
  await maybeCheckpoint(project);
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("summaries", "readonly");
      const request = transaction.objectStore("summaries").getAll();
      request.onsuccess = () => resolve(sortSummaries(request.result.filter(validSummary)));
      request.onerror = () => reject(request.error);
      transaction.onabort = () => reject(transaction.error || new Error("storage-failed"));
    });
  } finally { db.close(); }
}

export async function setActiveProject(id: string | null): Promise<void> {
  if (id !== null) assertProjectId(id);
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(["projects", "metadata"], "readwrite");
      const metadata = transaction.objectStore("metadata");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("storage-failed"));
      transaction.onabort = () => reject(transaction.error || new Error("storage-failed"));
      if (id === null) { metadata.put({ key: ACTIVE_PROJECT_KEY, value: null }); return; }
      const project = transaction.objectStore("projects").get(id);
      project.onsuccess = () => {
        if (!isValidProject(project.result)) { reject(new Error("project-not-found")); transaction.abort(); return; }
        metadata.put({ key: ACTIVE_PROJECT_KEY, value: id });
      };
    });
  } finally { db.close(); }
}

export async function deleteProject(id: string): Promise<void> {
  assertProjectId(id);
  await deleteProjectRevisions(id);
  await deleteProjectProxies(id);
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(["projects", "summaries", "metadata"], "readwrite");
      transaction.objectStore("projects").delete(id);
      transaction.objectStore("summaries").delete(id);
      const metadata = transaction.objectStore("metadata");
      const active = metadata.get(ACTIVE_PROJECT_KEY);
      active.onsuccess = () => {
        if (active.result?.value === id) metadata.put({ key: ACTIVE_PROJECT_KEY, value: null });
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("storage-failed"));
      transaction.onabort = () => reject(transaction.error || new Error("storage-failed"));
    });
  } finally { db.close(); }
}

export async function duplicateProject(id: string, newName?: string): Promise<EditorProject> {
  const original = await loadProject(id);
  if (!original) throw new Error("project-not-found");
  const project = {
    ...original,
    id: crypto.randomUUID(),
    name: (newName?.trim() || `${original.name} (copy)`).slice(0, 80),
    updatedAt: Date.now(),
  };
  await saveProject(project);
  return project;
}
