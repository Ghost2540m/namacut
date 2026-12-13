import { isValidProject, MAX_PROJECT_BYTES, type EditorProject, type MediaAsset } from "./model";

export type ProjectArchiveErrorCode = "invalid-project" | "unsupported-archive" | "archive-too-large" | "archive-corrupt" | "crypto-unavailable";

export class ProjectArchiveError extends Error {
  constructor(public readonly code: ProjectArchiveErrorCode) {
    super(code);
    this.name = "ProjectArchiveError";
  }
}

const MAGIC = new Uint8Array([78, 65, 77, 65, 67, 85, 84, 0]); // NAMACUT\0
const HEADER_BYTES = 48;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
export const MAX_ARCHIVE_BYTES = MAX_PROJECT_BYTES + MAX_MANIFEST_BYTES + HEADER_BYTES;

type ArchiveAsset = { metadata: Omit<MediaAsset, "blob">; size: number; blobType: string; sha256: string };
type ArchiveManifest = { format: "namacut-project"; archiveVersion: 1; project: Omit<EditorProject, "assets">; assets: ArchiveAsset[] };

function requireCrypto() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto.randomUUID) throw new ProjectArchiveError("crypto-unavailable");
}

async function digest(blob: Blob) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function validArchiveAsset(value: unknown): value is ArchiveAsset {
  if (!value || typeof value !== "object") return false;
  const asset = value as ArchiveAsset;
  return Number.isSafeInteger(asset.size) && asset.size >= 0 && asset.size <= MAX_PROJECT_BYTES &&
    typeof asset.blobType === "string" && asset.blobType.length <= 255 &&
    typeof asset.sha256 === "string" && /^[a-f0-9]{64}$/.test(asset.sha256) &&
    asset.metadata !== null && typeof asset.metadata === "object" && !Array.isArray(asset.metadata);
}

/** Binary manifest + raw media, without base64 expansion or third-party code. Not encrypted. */
export async function createProjectArchive(project: EditorProject): Promise<Blob> {
  requireCrypto();
  if (!isValidProject(project)) throw new ProjectArchiveError("invalid-project");
  const assets: ArchiveAsset[] = [];
  for (const asset of project.assets) {
    const { blob, ...metadata } = asset;
    assets.push({ metadata, size: blob.size, blobType: blob.type, sha256: await digest(blob) });
  }
  const { assets: media, ...details } = project;
  const manifest: ArchiveManifest = { format: "namacut-project", archiveVersion: 1, project: details, assets };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  if (manifestBytes.byteLength > MAX_MANIFEST_BYTES) throw new ProjectArchiveError("archive-too-large");
  const header = new Uint8Array(HEADER_BYTES);
  header.set(MAGIC);
  new DataView(header.buffer).setUint32(8, manifestBytes.byteLength, true);
  // Bytes 12..15 are reserved and must remain zero.
  header.set(new Uint8Array(await crypto.subtle.digest("SHA-256", manifestBytes)), 16);
  return new Blob([header, manifestBytes, ...media.map((asset) => asset.blob)], { type: "application/x-namacut-project" });
}

/** Restores into a fresh project ID, so importing can never overwrite a saved project. */
export async function restoreProjectArchive(file: Blob): Promise<EditorProject> {
  requireCrypto();
  if (!(file instanceof Blob) || file.size < HEADER_BYTES) throw new ProjectArchiveError("unsupported-archive");
  if (file.size > MAX_ARCHIVE_BYTES) throw new ProjectArchiveError("archive-too-large");
  const header = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  if (!MAGIC.every((byte, index) => header[index] === byte)) throw new ProjectArchiveError("unsupported-archive");
  const view = new DataView(header.buffer);
  const manifestLength = view.getUint32(8, true);
  if (view.getUint32(12, true) !== 0) throw new ProjectArchiveError("unsupported-archive");
  if (!manifestLength || manifestLength > MAX_MANIFEST_BYTES || HEADER_BYTES + manifestLength > file.size) throw new ProjectArchiveError("archive-corrupt");
  const manifestBlob = file.slice(HEADER_BYTES, HEADER_BYTES + manifestLength);
  const manifestDigest = new Uint8Array(await crypto.subtle.digest("SHA-256", await manifestBlob.arrayBuffer()));
  if (!manifestDigest.every((byte, index) => header[16 + index] === byte)) throw new ProjectArchiveError("archive-corrupt");
  let manifest: ArchiveManifest;
  try { manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await manifestBlob.arrayBuffer())); }
  catch { throw new ProjectArchiveError("archive-corrupt"); }
  if (!manifest || typeof manifest !== "object" || manifest.format !== "namacut-project" || manifest.archiveVersion !== 1) throw new ProjectArchiveError("unsupported-archive");
  if (!manifest.project || typeof manifest.project !== "object" || Array.isArray(manifest.project) || !Array.isArray(manifest.assets) || !manifest.assets.every(validArchiveAsset)) throw new ProjectArchiveError("archive-corrupt");
  const bytes = manifest.assets.reduce((sum, asset) => sum + asset.size, 0);
  if (!Number.isSafeInteger(bytes) || bytes > MAX_PROJECT_BYTES) throw new ProjectArchiveError("archive-too-large");
  if (HEADER_BYTES + manifestLength + bytes !== file.size) throw new ProjectArchiveError("archive-corrupt");
  let offset = HEADER_BYTES + manifestLength;
  const assets: MediaAsset[] = [];
  for (const entry of manifest.assets) {
    const blob = file.slice(offset, offset + entry.size, entry.blobType);
    if (await digest(blob) !== entry.sha256) throw new ProjectArchiveError("archive-corrupt");
    assets.push({ ...entry.metadata, blob });
    offset += entry.size;
  }
  const project: EditorProject = { ...manifest.project, id: crypto.randomUUID(), updatedAt: Date.now(), assets };
  if (!isValidProject(project)) throw new ProjectArchiveError("invalid-project");
  return project;
}
