import type { MediaAsset } from "./model";
import { openEditorDatabase, requestValue, transactionDone } from "./local-db";

export type PreviewProxy = { key: string; projectId: string; assetId: string; sourceSize: number; sourceDuration: number; blob: Blob; width: number; height: number; createdAt: number };
const open = () => openEditorDatabase("namacut-preview-proxies", (db) => { db.createObjectStore("proxies", { keyPath: "key" }).createIndex("projectId", "projectId"); });
export function proxyMatches(proxy: PreviewProxy, asset: MediaAsset) {
  return asset.kind !== "audio" && proxy.assetId === asset.id && proxy.sourceSize === asset.blob.size && Math.abs(proxy.sourceDuration - asset.duration) < .001 && proxy.blob instanceof Blob && proxy.blob.size > 0 && Number.isFinite(proxy.width) && proxy.width > 0 && Number.isFinite(proxy.height) && proxy.height > 0;
}
export async function listProjectProxies(projectId: string): Promise<PreviewProxy[]> {
  const db = await open();
  try { return await requestValue<PreviewProxy[]>(db.transaction("proxies", "readonly").objectStore("proxies").index("projectId").getAll(projectId)); }
  finally { db.close(); }
}
export async function savePreviewProxy(projectId: string, asset: MediaAsset, blob: Blob, width: number, height: number) {
  if (!blob.size || asset.kind === "audio" || width <= 0 || height <= 0 || !Number.isFinite(width + height)) throw new Error("invalid-proxy");
  const proxy: PreviewProxy = { key: `${projectId}:${asset.id}`, projectId, assetId: asset.id, sourceSize: asset.blob.size, sourceDuration: asset.duration, blob, width, height, createdAt: Date.now() };
  const db = await open();
  try { const tx = db.transaction("proxies", "readwrite"), done = transactionDone(tx); tx.objectStore("proxies").put(proxy); await done; return proxy; }
  finally { db.close(); }
}
export async function deleteProjectProxies(projectId: string) {
  const db = await open();
  try {
    const tx = db.transaction("proxies", "readwrite"), done = transactionDone(tx), store = tx.objectStore("proxies");
    const request = store.index("projectId").getAllKeys(projectId);
    request.onsuccess = () => request.result.forEach((key) => store.delete(key));
    await done;
  } finally { db.close(); }
}
