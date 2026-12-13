import { getBrowserSupabase } from "@/lib/supabase/client";
import { createProjectArchive, MAX_ARCHIVE_BYTES, restoreProjectArchive } from "./archive";
import { isValidProject, timelineDuration, type EditorProject } from "./model";

export type CloudProject = {
  id: string;
  owner_id: string;
  local_id: string;
  revision: string;
  chunk_count: number;
  archive_bytes: number;
  name: string;
  clip_count: number;
  duration: number;
  created_at: string;
  updated_at: string;
  cleanupPending?: boolean;
};

export type CloudProjectErrorCode = "setup-required" | "sign-in-required" | "cloud-unavailable" | "invalid-backup" | "stale-backup" | "upload-status-unknown" | "cleanup-incomplete";
export class CloudProjectError extends Error {
  constructor(public readonly code: CloudProjectErrorCode) {
    super(code);
    this.name = "CloudProjectError";
  }
}

export type CloudTransferOptions = { signal?: AbortSignal; onProgress?: (progress: number) => void };
export const CLOUD_PROJECT_CHUNK_BYTES = 8 * 1024 * 1024;
const BUCKET = "project-backups";
const CLOUD_FIELDS = "id,owner_id,local_id,revision,chunk_count,archive_bytes,name,clip_count,duration,created_at,updated_at";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function cloudChunkCount(archiveBytes: number) {
  if (!Number.isSafeInteger(archiveBytes) || archiveBytes < 48 || archiveBytes > MAX_ARCHIVE_BYTES) throw new CloudProjectError("invalid-backup");
  return Math.ceil(archiveBytes / CLOUD_PROJECT_CHUNK_BYTES);
}

export function cloudChunkPaths(ownerId: string, localId: string, revision: string, count: number) {
  if (typeof ownerId !== "string" || typeof localId !== "string" || typeof revision !== "string" || !UUID.test(ownerId) || !PROJECT_ID.test(localId) || !UUID.test(revision) || !Number.isSafeInteger(count) || count < 1 || count > Math.ceil(MAX_ARCHIVE_BYTES / CLOUD_PROJECT_CHUNK_BYTES)) throw new CloudProjectError("invalid-backup");
  return Array.from({ length: count }, (_, index) => `${ownerId}/${localId}/${revision}/${String(index).padStart(6, "0")}.bin`);
}

function rowFrom(value: unknown, ownerId: string): CloudProject {
  if (!value || typeof value !== "object") throw new CloudProjectError("invalid-backup");
  const row = value as CloudProject;
  if (typeof row.id !== "string" || !UUID.test(row.id) || row.owner_id !== ownerId || typeof row.local_id !== "string" || !PROJECT_ID.test(row.local_id) || typeof row.revision !== "string" || !UUID.test(row.revision) ||
      typeof row.name !== "string" || row.name.length > 80 || !Number.isSafeInteger(row.clip_count) || row.clip_count < 0 || row.clip_count > 11000 ||
      !Number.isFinite(row.duration) || row.duration < 0 || !Number.isFinite(Date.parse(row.created_at)) || !Number.isFinite(Date.parse(row.updated_at)) ||
      row.chunk_count !== cloudChunkCount(row.archive_bytes)) throw new CloudProjectError("invalid-backup");
  return row;
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Cloud transfer cancelled.", "AbortError");
}

function serviceError(error: unknown): CloudProjectError {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  return new CloudProjectError(["42P01", "PGRST205", "NoSuchBucket"].includes(code) ? "setup-required" : "cloud-unavailable");
}

async function connection() {
  let client;
  try { client = getBrowserSupabase(); } catch { throw new CloudProjectError("setup-required"); }
  if (!client) throw new CloudProjectError("setup-required");
  let userId: string;
  try {
    const { data: { user } } = await client.auth.getUser();
    if (!user) throw new CloudProjectError("sign-in-required");
    userId = user.id;
  } catch (error) { throw error instanceof CloudProjectError ? error : serviceError(error); }
  if (!UUID.test(userId)) throw new CloudProjectError("sign-in-required");
  return { client, userId };
}

type Client = NonNullable<ReturnType<typeof getBrowserSupabase>>;

async function currentCloudProject(client: Client, userId: string, localId: string) {
  const { data, error } = await client.from("editor_projects").select(CLOUD_FIELDS).eq("owner_id", userId).eq("local_id", localId).maybeSingle();
  if (error) throw serviceError(error);
  return data ? rowFrom(data, userId) : null;
}

async function removeChunks(client: Client, paths: string[]): Promise<boolean> {
  if (!paths.length) return true;
  try { const { error } = await client.storage.from(BUCKET).remove(paths); return !error; }
  catch { return false; }
}

/** Explicit user action only. A completed old revision remains intact until metadata commits. */
export async function uploadProjectBackup(project: EditorProject, options: CloudTransferOptions = {}): Promise<CloudProject> {
  if (!isValidProject(project)) throw new CloudProjectError("invalid-backup");
  checkAbort(options.signal);
  const { client, userId } = await connection();
  const previous = await currentCloudProject(client, userId, project.id);
  checkAbort(options.signal);
  options.onProgress?.(0);
  const archive = await createProjectArchive(project);
  checkAbort(options.signal);
  const revision = crypto.randomUUID();
  const paths = cloudChunkPaths(userId, project.id, revision, cloudChunkCount(archive.size));
  let commitAttempted = false;
  let committed: CloudProject | null = null;
  try {
    for (let index = 0; index < paths.length; index++) {
      checkAbort(options.signal);
      const start = index * CLOUD_PROJECT_CHUNK_BYTES;
      const chunk = archive.slice(start, Math.min(start + CLOUD_PROJECT_CHUNK_BYTES, archive.size), "application/octet-stream");
      const { error } = await client.storage.from(BUCKET).upload(paths[index], chunk, { contentType: "application/octet-stream", cacheControl: "0", upsert: false });
      if (error) throw serviceError(error);
      options.onProgress?.(0.95 * (index + 1) / paths.length);
    }
    checkAbort(options.signal);
    commitAttempted = true;
    const { data, error } = await client.from("editor_projects").upsert({
      owner_id: userId,
      local_id: project.id,
      revision,
      chunk_count: paths.length,
      archive_bytes: archive.size,
      name: project.name,
      clip_count: project.clips.length + (project.overlays?.length || 0),
      duration: timelineDuration(project.clips),
    }, { onConflict: "owner_id,local_id" }).select(CLOUD_FIELDS).single();
    if (error) throw serviceError(error);
    committed = rowFrom(data, userId);
    if (committed.revision !== revision) throw new CloudProjectError("cloud-unavailable");
  } catch (error) {
    if (commitAttempted) {
      // A failed network response may hide a successful DB commit. Never delete
      // new chunks unless a follow-up read proves this revision is not selected.
      let actual: CloudProject | null;
      try { actual = await currentCloudProject(client, userId, project.id); }
      catch { throw new CloudProjectError("upload-status-unknown"); }
      if (actual?.revision === revision) committed = actual;
      else await removeChunks(client, paths);
    } else await removeChunks(client, paths);
    if (!committed) throw error instanceof CloudProjectError || (error instanceof DOMException && error.name === "AbortError") ? error : serviceError(error);
  }
  if (!committed) throw new CloudProjectError("cloud-unavailable");
  if (previous && previous.revision !== committed.revision) {
    const cleaned = await removeChunks(client, cloudChunkPaths(userId, previous.local_id, previous.revision, previous.chunk_count));
    if (!cleaned) committed = { ...committed, cleanupPending: true };
  }
  options.onProgress?.(1);
  return committed;
}

export async function listCloudProjects(): Promise<CloudProject[]> {
  const { client, userId } = await connection();
  const projects: CloudProject[] = [];
  const pageSize = 200;
  for (let offset = 0; offset < 2000; offset += pageSize) {
    const { data, error } = await client.from("editor_projects").select(CLOUD_FIELDS).eq("owner_id", userId).order("updated_at", { ascending: false }).order("id").range(offset, offset + pageSize - 1);
    if (error) throw serviceError(error);
    projects.push(...(data || []).map((row) => rowFrom(row, userId)));
    if ((data?.length || 0) < pageSize) return projects;
  }
  throw new CloudProjectError("cloud-unavailable");
}

/** Downloading creates a new local identity; it never silently replaces local work. */
export async function downloadProjectBackup(project: CloudProject, options: CloudTransferOptions = {}): Promise<EditorProject> {
  checkAbort(options.signal);
  const { client, userId } = await connection();
  const row = rowFrom(project, userId);
  const paths = cloudChunkPaths(userId, row.local_id, row.revision, row.chunk_count);
  const parts: Blob[] = [];
  options.onProgress?.(0);
  for (let index = 0; index < paths.length; index++) {
    checkAbort(options.signal);
    const { data, error } = await client.storage.from(BUCKET).download(paths[index]);
    if (error || !(data instanceof Blob)) throw error ? serviceError(error) : new CloudProjectError("invalid-backup");
    const expected = Math.min(CLOUD_PROJECT_CHUNK_BYTES, row.archive_bytes - index * CLOUD_PROJECT_CHUNK_BYTES);
    if (data.size !== expected) throw new CloudProjectError("invalid-backup");
    parts.push(data);
    options.onProgress?.(0.95 * (index + 1) / paths.length);
  }
  checkAbort(options.signal);
  const restored = await restoreProjectArchive(new Blob(parts, { type: "application/x-namacut-project" }));
  checkAbort(options.signal);
  options.onProgress?.(1);
  return restored;
}

export async function deleteCloudProject(project: CloudProject): Promise<void> {
  const { client, userId } = await connection();
  const row = rowFrom(project, userId);
  const { data, error } = await client.from("editor_projects").delete().eq("owner_id", userId).eq("local_id", row.local_id).eq("revision", row.revision).select("id");
  if (error) throw serviceError(error);
  if (!data?.length) {
    const actual = await currentCloudProject(client, userId, row.local_id);
    if (actual) throw new CloudProjectError("stale-backup");
  }
  // Metadata is removed first. A failed cleanup can safely be retried with the
  // same row; deleting chunks first could leave a visible, broken backup.
  if (!await removeChunks(client, cloudChunkPaths(userId, row.local_id, row.revision, row.chunk_count))) throw new CloudProjectError("cleanup-incomplete");
}
