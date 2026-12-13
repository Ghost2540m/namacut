import type { EditorProject, SubtitleStyle } from "./model";
import type { ExportFormat } from "./export-video";
import type { ExportVariant } from "./export-queue";

export type PublishDestination = "reels" | "stories" | "youtube" | "podcast";

export type PublishPreset = {
  id: PublishDestination;
  title: string;
  titleFa: string;
  description: string;
  descriptionFa: string;
  aspect: NonNullable<ExportVariant["aspect"]>;
  fit: NonNullable<ExportVariant["fit"]>;
  resolution: 720 | 1080;
  format: ExportFormat;
  subtitleStyle: SubtitleStyle;
  safeInset: number;
};

/** Destination defaults are starting points; the user can still adjust every setting. */
export const PUBLISH_PRESETS: readonly PublishPreset[] = [
  { id: "reels", title: "Instagram Reels", titleFa: "ریلز اینستاگرام", description: "Vertical short video with captions clear of the controls.", descriptionFa: "ویدیوی عمودی با زیرنویس دور از دکمه‌های روی تصویر.", aspect: "9:16", fit: "cover", resolution: 1080, format: "mp4", subtitleStyle: { fontFamily: "Vazirmatn", fontSize: 0.044, color: "#ffffff", background: true, position: "bottom", safeArea: "short-video" }, safeInset: 0.16 },
  { id: "stories", title: "Stories", titleFa: "استوری", description: "Full-screen vertical framing with extra room at the top and bottom.", descriptionFa: "قاب عمودی تمام‌صفحه با حاشیهٔ بیشتر بالا و پایین.", aspect: "9:16", fit: "cover", resolution: 1080, format: "mp4", subtitleStyle: { fontFamily: "Vazirmatn", fontSize: 0.042, color: "#ffffff", background: true, position: "center", safeArea: "story" }, safeInset: 0.2 },
  { id: "youtube", title: "YouTube", titleFa: "یوتیوب", description: "Landscape video with readable Persian captions.", descriptionFa: "ویدیوی افقی با زیرنویس خوانای فارسی.", aspect: "16:9", fit: "cover", resolution: 1080, format: "mp4", subtitleStyle: { fontFamily: "Vazirmatn", fontSize: 0.043, color: "#ffffff", background: true, position: "bottom", safeArea: "standard" }, safeInset: 0.1 },
  { id: "podcast", title: "Podcast video", titleFa: "پادکست ویدیویی", description: "Landscape framing and larger captions for spoken content.", descriptionFa: "قاب افقی و زیرنویس درشت‌تر برای محتوای گفتاری.", aspect: "16:9", fit: "contain", resolution: 1080, format: "mp4", subtitleStyle: { fontFamily: "Vazirmatn", fontSize: 0.05, color: "#ffffff", background: true, position: "bottom", safeArea: "standard" }, safeInset: 0.12 },
];

export function getPublishPreset(id: PublishDestination): PublishPreset {
  const preset = PUBLISH_PRESETS.find((item) => item.id === id);
  if (!preset) throw new Error("unknown-publish-destination");
  return preset;
}

export function getPublishExportVariant(preset: PublishPreset): ExportVariant {
  return { aspect: preset.aspect, fit: preset.fit, resolution: preset.resolution, format: preset.format };
}

/** Apply layout defaults without changing edits, source media, or existing caption text/timing. */
export function applyPublishPreset(project: EditorProject, preset: PublishPreset): EditorProject {
  return {
    ...project,
    frame: { aspect: preset.aspect, fit: preset.fit },
    subtitleStyle: { ...preset.subtitleStyle },
    branding: project.branding ? {
      ...project.branding,
      logoX: project.branding.logoX ?? 0.08,
      logoY: project.branding.logoY ?? preset.safeInset / 2,
      logoWidth: project.branding.logoWidth ?? 0.16,
    } : project.branding,
  };
}
