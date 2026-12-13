import test from "node:test";
import assert from "node:assert/strict";
import { importTypeScript } from "./helpers/load-typescript.mjs";

const history = await importTypeScript(new URL("../lib/editor/revisions.ts", import.meta.url));
const proxies = await importTypeScript(new URL("../lib/editor/proxy-storage.ts", import.meta.url));
const { createProject } = await importTypeScript(new URL("../lib/editor/model.ts", import.meta.url));

function project() {
  const value = createProject("Milestone");
  value.assets = [{ id: "source", name: "source.webm", blob: new Blob(["video"], { type: "video/webm" }), duration: 5, width: 320, height: 180, type: "video/webm" }];
  value.clips = [{ id: "clip", assetId: "source", name: "Clip", inPoint: 0, outPoint: 5, volume: 1 }];
  return value;
}

function revision(overrides = {}) {
  return { id: "revision", projectId: "project", name: "Milestone", createdAt: 1000, snapshotUpdatedAt: 1000, automatic: true, mediaBytes: 5, ...overrides };
}

test("history retention preserves the newest twelve versions without mutating the list", () => {
  const items = Array.from({ length: 15 }, (_, index) => revision({ id: `v${index}`, createdAt: index }));
  const order = items.map((item) => item.id);
  assert.deepEqual(history.versionsToRemove(items), ["v2", "v1", "v0"]);
  assert.deepEqual(items.map((item) => item.id), order);
});

test("automatic checkpoints require a changed nonempty timeline and honor the interval", () => {
  const value = project(); value.updatedAt = 2000;
  const previous = revision({ snapshotUpdatedAt: 1000 });
  assert.equal(history.checkpointDue([], value, 2000), true);
  assert.equal(history.checkpointDue([previous], value, previous.createdAt + history.CHECKPOINT_INTERVAL - 1), false);
  assert.equal(history.checkpointDue([previous], value, previous.createdAt + history.CHECKPOINT_INTERVAL), true);
  assert.equal(history.checkpointDue([{ ...previous, snapshotUpdatedAt: value.updatedAt }], value, 1e6), false);
  assert.equal(history.checkpointDue([], { ...value, clips: [] }, 1e6), false);
  assert.equal(history.checkpointDue([], { ...value, clips: [], overlays: [{ ...value.clips[0], start: 0 }] }, 2000), true);
});

test("automatic history failure is isolated from primary saving and raises a warning", async () => {
  const value = project();
  assert.equal(history.hasRevisionWarning(value.id), false);
  await history.maybeCheckpoint(value);
  assert.equal(history.hasRevisionWarning(value.id), true);
});

test("invalid named snapshots are rejected before touching storage", async () => {
  const value = project();
  await assert.rejects(history.saveRevision(value, " "), /invalid-revision/);
  await assert.rejects(history.saveRevision(value, "a".repeat(61)), /invalid-revision/);
  await assert.rejects(history.saveRevision({ ...value, assets: [] }, "Broken media"), /invalid-revision/);
});

test("preview caches match the source and reject malformed or audio-only entries", () => {
  const asset = project().assets[0];
  const cached = { key: "project:source", projectId: "project", assetId: asset.id, sourceSize: asset.blob.size, sourceDuration: asset.duration, blob: new Blob(["proxy"], { type: "video/webm" }), width: 426, height: 240, createdAt: 1000 };
  assert.equal(proxies.proxyMatches(cached, asset), true);
  for (const patch of [{ assetId: "other" }, { sourceSize: 999 }, { sourceDuration: 6 }, { blob: new Blob() }, { width: 0 }, { width: NaN }, { height: Infinity }]) {
    assert.equal(proxies.proxyMatches({ ...cached, ...patch }, asset), false);
  }
  assert.equal(proxies.proxyMatches(cached, { ...asset, kind: "audio" }), false);
});

test("invalid proxies cannot be written into the preview cache", async () => {
  const asset = project().assets[0];
  await assert.rejects(proxies.savePreviewProxy("project", asset, new Blob(), 320, 180), /invalid-proxy/);
  await assert.rejects(proxies.savePreviewProxy("project", asset, asset.blob, NaN, 180), /invalid-proxy/);
  await assert.rejects(proxies.savePreviewProxy("project", { ...asset, kind: "audio" }, asset.blob, 320, 180), /invalid-proxy/);
});
