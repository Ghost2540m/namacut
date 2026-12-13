import type { Branding, ClipAppearance, EditorProject, ProjectFrame, SubtitleStyle } from "./model";

export type EditorTemplate = {
  id: string;
  name: string;
  appearance: ClipAppearance;
  frame?: ProjectFrame;
  subtitleStyle?: SubtitleStyle;
  branding?: Branding;
};

export const TEMPLATE_STORAGE_KEY = "namacut-editor-templates-v1";
export const MAX_PERSONAL_TEMPLATES = 20;
export const MAX_LOGO_DATA_LENGTH = 1_400_000;
const FONTS = ["Tahoma", "Arial", "Georgia", "Vazirmatn"];

export class TemplateError extends Error {
  constructor(public readonly code: "invalid-template" | "template-limit" | "storage-full" | "storage-unavailable" | "storage-corrupt") { super(code); this.name = "TemplateError"; }
}

export const BUILTIN_TEMPLATES: readonly EditorTemplate[] = [
  { id: "builtin-education", name: "آموزش / Education", appearance: { titleFont: "Tahoma", textColor: "#ffffff", titlePosition: "top", title: "" }, frame: { aspect: "16:9", fit: "contain" }, subtitleStyle: { fontFamily: "Tahoma", fontSize: 0.045, color: "#ffffff", background: true, position: "bottom" } },
  { id: "builtin-product", name: "معرفی محصول / Product", appearance: { titleFont: "Arial", textColor: "#f7dc87", titlePosition: "center", title: "", contrast: 1.08, saturation: 1.05 }, frame: { aspect: "1:1", fit: "cover" }, subtitleStyle: { fontFamily: "Arial", fontSize: 0.045, color: "#ffffff", background: true, position: "bottom" } },
  { id: "builtin-vlog", name: "ولاگ / Vlog", appearance: { titleFont: "Vazirmatn", textColor: "#d1b7ff", titlePosition: "bottom", title: "", fadeIn: 0.25, fadeOut: 0.25 }, frame: { aspect: "9:16", fit: "cover" }, subtitleStyle: { fontFamily: "Vazirmatn", fontSize: 0.04, color: "#fff0a8", background: true, position: "bottom" } },
];

export function validateBranding(value: unknown): value is Branding {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const branding = value as Branding;
  if (branding.logoDataUrl !== undefined && (typeof branding.logoDataUrl !== "string" || branding.logoDataUrl.length > MAX_LOGO_DATA_LENGTH || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(branding.logoDataUrl))) return false;
  return (["logoX", "logoY"] as const).every((field) => branding[field] === undefined || Number.isFinite(branding[field]) && branding[field]! >= 0 && branding[field]! <= 1) &&
    (branding.logoWidth === undefined || Number.isFinite(branding.logoWidth) && branding.logoWidth >= 0.05 && branding.logoWidth <= 0.5);
}

function validAppearance(value: unknown): value is ClipAppearance {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const appearance = value as ClipAppearance;
  for (const key of ["brightness", "contrast", "saturation"] as const) if (appearance[key] !== undefined && (!Number.isFinite(appearance[key]) || appearance[key]! < 0 || appearance[key]! > 2)) return false;
  for (const key of ["fadeIn", "fadeOut"] as const) if (appearance[key] !== undefined && (!Number.isFinite(appearance[key]) || appearance[key]! < 0 || appearance[key]! > 10)) return false;
  return (appearance.title === undefined || typeof appearance.title === "string" && appearance.title.length <= 120) &&
    (appearance.titleFont === undefined || FONTS.includes(appearance.titleFont)) &&
    (appearance.titlePosition === undefined || ["top", "center", "bottom"].includes(appearance.titlePosition)) &&
    (appearance.textColor === undefined || typeof appearance.textColor === "string" && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(appearance.textColor));
}

export function validateTemplate(value: unknown): value is EditorTemplate {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const template = value as EditorTemplate;
  if (typeof template.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(template.id) || typeof template.name !== "string" || !template.name.trim() || template.name.length > 60 || !validAppearance(template.appearance)) return false;
  if (template.frame !== undefined && (!template.frame || typeof template.frame !== "object" || Array.isArray(template.frame) || template.frame.aspect !== undefined && !["source", "16:9", "9:16", "1:1"].includes(template.frame.aspect) || template.frame.fit !== undefined && !["contain", "cover"].includes(template.frame.fit))) return false;
  if (template.subtitleStyle !== undefined) {
    const style = template.subtitleStyle;
    if (!style || typeof style !== "object" || Array.isArray(style) ||
      style.fontFamily !== undefined && !FONTS.includes(style.fontFamily) ||
      style.fontSize !== undefined && (!Number.isFinite(style.fontSize) || style.fontSize < 0.02 || style.fontSize > 0.1) ||
      style.color !== undefined && (typeof style.color !== "string" || !/^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(style.color)) ||
      style.background !== undefined && typeof style.background !== "boolean" ||
      style.position !== undefined && !["top", "center", "bottom"].includes(style.position)) return false;
  }
  return template.branding === undefined || validateBranding(template.branding);
}

// Whitelist settings instead of serializing media, captions, IDs or arbitrary data.
function copyTemplate(template: EditorTemplate): EditorTemplate {
  const { brightness, contrast, saturation, fadeIn, fadeOut, title, titleFont, titlePosition, textColor } = template.appearance;
  return {
    id: template.id, name: template.name,
    appearance: { brightness, contrast, saturation, fadeIn, fadeOut, title, titleFont, titlePosition, textColor },
    ...(template.frame ? { frame: { aspect: template.frame.aspect, fit: template.frame.fit } } : {}),
    ...(template.subtitleStyle ? { subtitleStyle: { fontFamily: template.subtitleStyle.fontFamily, fontSize: template.subtitleStyle.fontSize, color: template.subtitleStyle.color, background: template.subtitleStyle.background, position: template.subtitleStyle.position } } : {}),
    ...(template.branding ? { branding: { logoDataUrl: template.branding.logoDataUrl, logoX: template.branding.logoX, logoY: template.branding.logoY, logoWidth: template.branding.logoWidth } } : {}),
  };
}

export function captureTemplate(project: EditorProject, name: string): EditorTemplate {
  const template: EditorTemplate = {
    id: crypto.randomUUID(), name: name.trim(),
    appearance: { ...project.templateAppearance, ...project.clips[0]?.appearance },
    frame: project.frame, subtitleStyle: project.subtitleStyle, branding: project.branding || {},
  };
  if (!validateTemplate(template)) throw new TemplateError("invalid-template");
  return copyTemplate(template);
}

/** Titles are introductory; a template never repeats them on every clip. */
export function applyTemplate(project: EditorProject, value: EditorTemplate): EditorProject {
  if (!validateTemplate(value)) throw new TemplateError("invalid-template");
  const template = copyTemplate(value);
  return {
    ...project,
    templateAppearance: { ...template.appearance },
    frame: template.frame ? { ...template.frame } : project.frame,
    subtitleStyle: template.subtitleStyle ? { ...template.subtitleStyle } : project.subtitleStyle,
    branding: template.branding ? { ...template.branding } : project.branding,
    clips: project.clips.map((clip, index) => ({
      ...clip,
      appearance: {
        ...clip.appearance,
        ...Object.fromEntries(Object.entries(template.appearance).filter(([, item]) => item !== undefined)),
        title: index === 0 ? template.appearance.title ?? "" : clip.appearance?.title ?? "",
      },
    })),
  };
}

type TemplateStorage = Pick<Storage, "getItem" | "setItem">;

export function loadTemplates(storage?: TemplateStorage): EditorTemplate[] {
  try {
    const source = (storage || localStorage).getItem(TEMPLATE_STORAGE_KEY);
    if (!source) return [];
    if (source.length > 4 * 1024 * 1024) throw new TemplateError("storage-corrupt");
    const values: unknown = JSON.parse(source);
    if (!Array.isArray(values) || values.length > MAX_PERSONAL_TEMPLATES || !values.every(validateTemplate) || new Set(values.map((item) => item.id)).size !== values.length) throw new TemplateError("storage-corrupt");
    return values.map(copyTemplate);
  } catch (error) { throw error instanceof TemplateError ? error : new TemplateError(error instanceof SyntaxError ? "storage-corrupt" : "storage-unavailable"); }
}

export function saveTemplates(values: EditorTemplate[], storage?: TemplateStorage): void {
  if (!Array.isArray(values) || !values.every(validateTemplate) || new Set(values.map((item) => item.id)).size !== values.length) throw new TemplateError("invalid-template");
  if (values.length > MAX_PERSONAL_TEMPLATES) throw new TemplateError("template-limit");
  const source = JSON.stringify(values.map(copyTemplate));
  if (source.length > 4 * 1024 * 1024) throw new TemplateError("storage-full");
  try { (storage || localStorage).setItem(TEMPLATE_STORAGE_KEY, source); }
  catch (error) { throw new TemplateError(error instanceof DOMException && error.name === "QuotaExceededError" ? "storage-full" : "storage-unavailable"); }
}
