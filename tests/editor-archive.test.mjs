import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

// Node's type stripper does not resolve extensionless browser imports. Compile the
// two dependency-free modules together so these tests run against the real source.
const model = await readFile(new URL("../lib/editor/model.ts", import.meta.url), "utf8");
const archive = (await readFile(new URL("../lib/editor/archive.ts", import.meta.url), "utf8"))
  .replace(/^import .* from "\.\/model";\r?$/m, "");
const javascript = ts.transpileModule(model + "\n" + archive, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { createProject, createProjectArchive, restoreProjectArchive, MAX_ARCHIVE_BYTES } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);

function sampleProject() {
  const project = createProject("سفر / Film");
  project.assets = [{ id: "source", name: "sample.webm", blob: new Blob(["real-media-payload"], { type: "video/webm" }), duration: 2, width: 320, height: 180, type: "video/webm", thumbnail: "data:image/jpeg;base64,YQ==" }];
  project.clips = [{ id: "clip", assetId: "source", name: "Sample", inPoint: 0.2, outPoint: 1.8, volume: 0.5, appearance: { brightness: 1.2, title: "قصهٔ من", titlePosition: "bottom" } }];
  return project;
}

test("portable project backup preserves blobs, Unicode and clip appearance with a new identity", async () => {
  const source = sampleProject();
  const backup = await createProjectArchive(source);
  const restored = await restoreProjectArchive(backup);
  assert.notEqual(restored.id, source.id);
  assert.equal(restored.name, source.name);
  assert.deepEqual(restored.clips, source.clips);
  assert.equal(await restored.assets[0].blob.text(), "real-media-payload");
  assert.equal(restored.assets[0].blob.type, "video/webm");
  assert.equal(restored.assets[0].thumbnail, source.assets[0].thumbnail);
  assert.equal(source.id.length > 0, true);
});

test("empty projects can be backed up without inventing media", async () => {
  const restored = await restoreProjectArchive(await createProjectArchive(createProject("Empty")));
  assert.deepEqual(restored.assets, []);
  assert.deepEqual(restored.clips, []);
});
test("audio layers and their source blobs survive a portable backup", async () => {
  const source = sampleProject();
  source.assets.push({ id: "music", name: "music.ogg", blob: new Blob(["audio-payload"], { type: "audio/ogg" }), type: "audio/ogg", duration: 2, width: 0, height: 0, kind: "audio" });
  source.overlays = [{ id: "sound", assetId: "music", name: "Music", start: 0.4, inPoint: 0, outPoint: 1.5, volume: 0.6 }];
  const restored = await restoreProjectArchive(await createProjectArchive(source));
  assert.deepEqual(restored.overlays, source.overlays);
  assert.equal(restored.assets[1].kind, "audio");
  assert.equal(await restored.assets[1].blob.text(), "audio-payload");
});

test("truncated, appended and corrupted media are rejected", async () => {
  const good = await createProjectArchive(sampleProject());
  await assert.rejects(restoreProjectArchive(good.slice(0, good.size - 1)), { code: "archive-corrupt" });
  await assert.rejects(restoreProjectArchive(new Blob([good, "extra"])), { code: "archive-corrupt" });
  const bytes = new Uint8Array(await good.arrayBuffer());
  bytes[bytes.length - 1] ^= 0xff;
  await assert.rejects(restoreProjectArchive(new Blob([bytes])), { code: "archive-corrupt" });
});

test("manifest corruption and unknown archive formats are rejected", async () => {
  const bytes = new Uint8Array(await (await createProjectArchive(sampleProject())).arrayBuffer());
  bytes[60] ^= 1;
  await assert.rejects(restoreProjectArchive(new Blob([bytes])), { code: "archive-corrupt" });
  await assert.rejects(restoreProjectArchive(new Blob(["This is not a project"])), { code: "unsupported-archive" });
});

test("oversized input is rejected before allocating its payload", async () => {
  class OversizedBlob extends Blob { get size() { return MAX_ARCHIVE_BYTES + 1; } }
  await assert.rejects(restoreProjectArchive(new OversizedBlob()), { code: "archive-too-large" });
});

test("invalid timelines cannot be exported as valid backups", async () => {
  const project = sampleProject();
  project.clips[0].outPoint = 300;
  await assert.rejects(createProjectArchive(project), { code: "invalid-project" });
});
