import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../lib/editor/templates.ts", import.meta.url), "utf8");
const javascript = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { BUILTIN_TEMPLATES, captureTemplate, applyTemplate, loadTemplates, saveTemplates, validateTemplate, validateBranding, TEMPLATE_STORAGE_KEY, MAX_PERSONAL_TEMPLATES } = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);

function project() {
  const clip = { id: "first", assetId: "asset", name: "Film", inPoint: 0, outPoint: 2, volume: 0.7 };
  return { version: 1, id: "project-one", name: "Private film", updatedAt: 1, assets: [{ id: "asset", blob: new Blob(["private-source-video"]) }], clips: [{ ...clip, appearance: { title: "عنوان آغازین", titleFont: "Tahoma", textColor: "#ffcc00", contrast: 1.2 } }, { ...clip, id: "second", appearance: { title: "A later title", brightness: 0.8 } }], frame: { aspect: "9:16", fit: "cover" }, subtitleStyle: { color: "#ffffff", fontSize: 0.04 }, branding: { logoDataUrl: "data:image/png;base64,YQ==", logoX: 0.04, logoY: 0.05, logoWidth: 0.15 } };
}

function memoryStorage() {
  const values = new Map();
  return { getItem(key) { return values.get(key) ?? null; }, setItem(key, value) { values.set(key, value); } };
}

test("personal templates capture style and branding without media or project identity", () => {
  const original = project();
  const template = captureTemplate(original, "  آموزش من  ");
  assert.equal(template.name, "آموزش من"); assert.notEqual(template.id, original.id);
  assert.equal(template.appearance.title, "عنوان آغازین");
  assert.deepEqual(template.frame, original.frame); assert.deepEqual(template.branding, original.branding);
  assert.equal(template.assets, undefined); assert.equal(template.clips, undefined);
  assert(!JSON.stringify(template).includes("private-source-video"));
  template.appearance.title = "Changed"; template.frame.aspect = "1:1";
  assert.equal(original.clips[0].appearance.title, "عنوان آغازین"); assert.equal(original.frame.aspect, "9:16");
});

test("applying a template preserves media, trims and later titles and stores import defaults", () => {
  const original = project();
  const template = captureTemplate(original, "Brand"); template.appearance.title = "New opening"; template.appearance.textColor = "#d1b7ff";
  const result = applyTemplate(original, template);
  assert.equal(result.assets, original.assets); assert.equal(result.id, original.id);
  assert.equal(result.clips[0].appearance.title, "New opening"); assert.equal(result.clips[1].appearance.title, "A later title");
  assert.equal(result.clips[1].appearance.textColor, "#d1b7ff");
  assert.equal(result.clips[1].inPoint, original.clips[1].inPoint); assert.equal(result.clips[1].volume, original.clips[1].volume);
  assert.equal(result.templateAppearance.title, "New opening");
  assert.equal(original.clips[0].appearance.title, "عنوان آغازین");
});

test("empty project templates preserve future title defaults and no-logo choices", () => {
  const original = project(); original.clips = []; original.branding = undefined; original.templateAppearance = { title: "An intro", titleFont: "Georgia" };
  const template = captureTemplate(original, "Future");
  assert.equal(template.appearance.title, "An intro"); assert.equal(template.branding.logoDataUrl, undefined);
  const target = applyTemplate(project(), template);
  assert.equal(target.branding.logoDataUrl, undefined);
});

test("built-ins are valid and preserve a personal logo while changing frame/style", () => {
  for (const template of BUILTIN_TEMPLATES) assert.equal(validateTemplate(template), true);
  const original = project(); const result = applyTemplate(original, BUILTIN_TEMPLATES[0]);
  assert.equal(result.branding, original.branding); assert.equal(result.frame.aspect, "16:9");
});

test("saved templates round trip and invalid or corrupted settings never overwrite storage", () => {
  const storage = memoryStorage();
  saveTemplates([captureTemplate(project(), "Brand")], storage);
  const saved = storage.getItem(TEMPLATE_STORAGE_KEY);
  assert.equal(loadTemplates(storage)[0].name, "Brand");
  const malformed = { ...BUILTIN_TEMPLATES[0], frame: { aspect: "bad" } };
  assert.throws(() => saveTemplates([malformed], storage), { code: "invalid-template" });
  assert.equal(storage.getItem(TEMPLATE_STORAGE_KEY), saved);
  storage.setItem(TEMPLATE_STORAGE_KEY, "{broken");
  assert.throws(() => loadTemplates(storage), { code: "storage-corrupt" });
  storage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify([malformed]));
  assert.throws(() => loadTemplates(storage), { code: "storage-corrupt" });
});

test("template limits, unsafe logo URLs, and quota errors are explicit", () => {
  const storage = memoryStorage();
  const tooMany = Array.from({ length: MAX_PERSONAL_TEMPLATES + 1 }, () => captureTemplate(project(), "Brand"));
  assert.throws(() => saveTemplates(tooMany, storage), { code: "template-limit" });
  assert.equal(validateBranding({ logoDataUrl: "https://example.invalid/logo.png" }), false);
  assert.equal(validateBranding({ logoDataUrl: "data:image/svg+xml;base64,PHN2Zz4=" }), false);
  assert.equal(validateBranding({ logoWidth: 2 }), false);
  assert.equal(validateTemplate({ ...BUILTIN_TEMPLATES[0], appearance: { titleFont: "url(evil)" } }), false);
  assert.throws(() => saveTemplates([captureTemplate(project(), "Brand")], { setItem() { throw new DOMException("full", "QuotaExceededError"); } }), { code: "storage-full" });
  assert.throws(() => captureTemplate(project(), " "), { code: "invalid-template" });
});
