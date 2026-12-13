import { MIN_CLIP_DURATION, type MediaAsset } from "./model";

export async function readMedia(file: File): Promise<MediaAsset> {
  const audioOnly = file.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac|weba)$/i.test(file.name);
  if (!file.size || !(audioOnly || file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name))) throw new Error("invalid-media");
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  const url = URL.createObjectURL(file);
  function waitFor(event: "loadedmetadata" | "seeked" | "loadeddata") {
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); video.removeEventListener(event, done); video.removeEventListener("error", failed); };
      const done = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error("unsupported-media")); };
      const timer = setTimeout(() => { cleanup(); reject(new Error("media-timeout")); }, 15000);
      video.addEventListener(event, done, { once: true });
      video.addEventListener("error", failed, { once: true });
    });
  }
  try {
    const metadata = waitFor("loadedmetadata");
    video.src = url;
    await metadata;
    // Some camera/MediaRecorder WebM files have no duration in the container.
    if (!Number.isFinite(video.duration)) {
      const seek = waitFor("seeked");
      video.currentTime = 1e10;
      await seek;
    }
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration < MIN_CLIP_DURATION || (!audioOnly && (!video.videoWidth || !video.videoHeight))) throw new Error("unsupported-media");
    if (audioOnly) return { id: crypto.randomUUID(), name: file.name, blob: file, duration, width: 0, height: 0, type: file.type || "audio/mpeg", kind: "audio" };
    const seek = waitFor("seeked");
    video.currentTime = Math.min(duration / 2, 0.1);
    await seek;
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = Math.round(240 * video.videoHeight / video.videoWidth);
    const context = canvas.getContext("2d");
    context?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return { id: crypto.randomUUID(), name: file.name, blob: file, type: file.type, kind: "video", duration, width: video.videoWidth, height: video.videoHeight, thumbnail: context ? canvas.toDataURL("image/jpeg", 0.65) : undefined };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
