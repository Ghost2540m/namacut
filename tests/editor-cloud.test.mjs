import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

// Exercise the transfer coordinator with an in-memory API, not a live account.
const model = await readFile(new URL("../lib/editor/model.ts", import.meta.url), "utf8");
const archive = (await readFile(new URL("../lib/editor/archive.ts", import.meta.url), "utf8")).replace(/^import .* from "\.\/model";\r?$/m, "");
const cloud = (await readFile(new URL("../lib/editor/cloud-projects.ts", import.meta.url), "utf8"))
  .replace(/^import .*;\r?$/gm, "");
const code = ts.transpileModule(`const getBrowserSupabase = () => globalThis.__cloudClient;\n${model}\n${archive}\n${cloud}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const api = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function fakeCloud() {
  const state = { rows: new Map(), files: new Map(), events: [], uploadCount: 0, failUploadAt: 0, failCommitResponse: false, failVerification: false, committed: false, abortAfterUpload: null };
  function query() {
    const filters = {};
    let action = "read", payload;
    function matches(row) { return Object.entries(filters).every(([key, value]) => row[key] === value); }
    function read() {
      if (state.failVerification && state.committed) return { data: null, error: { code: "NETWORK" } };
      return { data: Array.from(state.rows.values()).filter(matches), error: null };
    }
    const builder = {
      select() { return this; }, eq(key, value) { filters[key] = value; return this; }, order() { return this; },
      range(from, to) { const result = read(); return Promise.resolve({ ...result, data: result.data?.slice(from, to + 1) || null }); },
      maybeSingle() { const result = read(); return Promise.resolve({ ...result, data: result.data?.[0] || null }); },
      upsert(value) { action = "upsert"; payload = value; return this; }, delete() { action = "delete"; return this; },
      single() {
        if (action !== "upsert") throw new Error("Unexpected single");
        const key = `${payload.owner_id}:${payload.local_id}`;
        const previous = state.rows.get(key);
        const row = { ...payload, id: previous?.id || crypto.randomUUID(), created_at: previous?.created_at || new Date().toISOString(), updated_at: new Date().toISOString() };
        state.rows.set(key, row); state.committed = true; state.events.push(`commit:${row.revision}`);
        return Promise.resolve(state.failCommitResponse ? { data: null, error: { code: "NETWORK" } } : { data: row, error: null });
      },
      then(resolve, reject) {
        try {
          if (action !== "delete") return Promise.resolve(read()).then(resolve, reject);
          const removed = [];
          for (const [key, row] of state.rows) if (matches(row)) { removed.push({ id: row.id }); state.rows.delete(key); }
          return Promise.resolve({ data: removed, error: null }).then(resolve, reject);
        } catch (error) { return Promise.reject(error).then(resolve, reject); }
      },
    };
    return builder;
  }
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: OWNER } }, error: null }) },
    from: query,
    storage: { from: () => ({
      upload: async (path, blob, options) => {
        state.uploadCount += 1;
        assert.equal(options.upsert, false);
        assert(blob.size <= api.CLOUD_PROJECT_CHUNK_BYTES);
        if (state.failUploadAt === state.uploadCount) return { data: null, error: { code: "NETWORK" } };
        state.files.set(path, blob); state.events.push(`upload:${path}`);
        state.abortAfterUpload?.abort();
        return { data: { path }, error: null };
      },
      download: async (path) => ({ data: state.files.get(path) || null, error: state.files.has(path) ? null : { code: "404" } }),
      remove: async (paths) => { for (const path of paths) { state.files.delete(path); state.events.push(`remove:${path}`); } return { data: paths, error: null }; },
    }) },
  };
  globalThis.__cloudClient = client;
  return state;
}

function project(bytes = 20) {
  const value = api.createProject("Cloud test");
  value.assets = [{ id: "source", name: "sample.webm", blob: new Blob([new Uint8Array(bytes)], { type: "video/webm" }), type: "video/webm", duration: 2, width: 320, height: 180 }];
  value.clips = [{ id: "clip", assetId: "source", name: "Sample", inPoint: 0, outPoint: 2, volume: 1 }];
  return value;
}

test("cloud chunk bounds and object paths reject traversal", () => {
  assert.equal(api.cloudChunkCount(api.CLOUD_PROJECT_CHUNK_BYTES), 1);
  assert.equal(api.cloudChunkCount(api.CLOUD_PROJECT_CHUNK_BYTES + 1), 2);
  assert.equal(api.cloudChunkCount(api.MAX_ARCHIVE_BYTES), 65);
  assert.throws(() => api.cloudChunkCount(Infinity), { code: "invalid-backup" });
  assert.throws(() => api.cloudChunkPaths(OWNER, "../other", OTHER, 1), { code: "invalid-backup" });
  assert.throws(() => api.cloudChunkPaths(OWNER, "valid", "../revision", 1), { code: "invalid-backup" });
});

test("private backup upload/list/download/delete round trip", async () => {
  const state = fakeCloud(); const source = project(); const progress = [];
  const row = await api.uploadProjectBackup(source, { onProgress: value => progress.push(value) });
  assert.equal(state.files.size, 1); assert.equal((await api.listCloudProjects()).length, 1);
  const restored = await api.downloadProjectBackup(row);
  assert.notEqual(restored.id, source.id); assert.equal(restored.assets[0].blob.size, 20); assert.deepEqual(restored.clips, source.clips);
  assert.equal(progress[0], 0); assert.equal(progress.at(-1), 1);
  await api.deleteCloudProject(row); assert.equal(state.files.size, 0); assert.equal(state.rows.size, 0);
});

test("failed replacement removes partial new chunks and preserves old backup", async () => {
  const state = fakeCloud(); const source = project(); const old = await api.uploadProjectBackup(source);
  const oldPaths = Array.from(state.files.keys());
  state.uploadCount = 0; state.failUploadAt = 2;
  const changed = project(api.CLOUD_PROJECT_CHUNK_BYTES + 1024); changed.id = source.id;
  await assert.rejects(api.uploadProjectBackup(changed), { code: "cloud-unavailable" });
  assert.equal(Array.from(state.rows.values())[0].revision, old.revision);
  assert.deepEqual(Array.from(state.files.keys()), oldPaths);
});

test("old media is removed only after a successful replacement commit", async () => {
  const state = fakeCloud(); const source = project(); const old = await api.uploadProjectBackup(source);
  const oldPath = Array.from(state.files.keys())[0]; state.events.length = 0;
  const row = await api.uploadProjectBackup({ ...source, name: "New revision" });
  assert.notEqual(row.revision, old.revision);
  assert(state.events.indexOf(`commit:${row.revision}`) < state.events.indexOf(`remove:${oldPath}`));
  assert.equal(state.files.size, 1);
});

test("lost commit response is recovered by verifying the selected revision", async () => {
  const state = fakeCloud(); const source = project(); await api.uploadProjectBackup(source);
  state.failCommitResponse = true;
  const row = await api.uploadProjectBackup(source);
  assert.equal(row.revision, Array.from(state.rows.values())[0].revision);
  assert.equal(state.files.size, row.chunk_count);
});

test("unknown commit status keeps both revisions rather than deleting a good backup", async () => {
  const state = fakeCloud(); const source = project(); await api.uploadProjectBackup(source);
  const oldPaths = Array.from(state.files.keys());
  state.committed = false; state.failCommitResponse = true; state.failVerification = true;
  await assert.rejects(api.uploadProjectBackup(source), { code: "upload-status-unknown" });
  assert(oldPaths.every(path => state.files.has(path)));
  assert.equal(state.files.size, 2);
});

test("cancelling between chunks cleans the incomplete revision", async () => {
  const state = fakeCloud(); const abort = new AbortController(); state.abortAfterUpload = abort;
  await assert.rejects(api.uploadProjectBackup(project(api.CLOUD_PROJECT_CHUNK_BYTES + 1024), { signal: abort.signal }), { name: "AbortError" });
  assert.equal(state.files.size, 0); assert.equal(state.rows.size, 0);
});

test("download refuses a row owned by a different account", async () => {
  fakeCloud(); const row = await api.uploadProjectBackup(project());
  await assert.rejects(api.downloadProjectBackup({ ...row, owner_id: OTHER }), { code: "invalid-backup" });
});
