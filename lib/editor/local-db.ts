/** Small independent caches keep project-schema upgrades backward compatible. */
export function openEditorDatabase(name: string, upgrade: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error("storage-unavailable")); return; }
    let blocked = false;
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => upgrade(request.result);
    request.onblocked = () => { blocked = true; reject(new Error("storage-blocked")); };
    request.onerror = () => reject(request.error || new Error("storage-unavailable"));
    request.onsuccess = () => { const db = request.result; if (blocked) { db.close(); return; } db.onversionchange = () => db.close(); resolve(db); };
  });
}

export function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("storage-failed"));
    transaction.onabort = () => reject(transaction.error || new Error("storage-failed"));
  });
}

export function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error || new Error("storage-failed")); });
}
