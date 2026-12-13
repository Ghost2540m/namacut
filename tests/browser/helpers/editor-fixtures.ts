import { expect, type Page } from "@playwright/test";

/** Fresh Playwright contexts start in Persian; also supports an already-English page. */
export async function openTestEditor(page: Page) {
  await page.goto("/workspace");
  const englishToggle = page.getByRole("button", { name: "EN", exact: true });
  const projectName = page.getByRole("textbox", { name: "Project name", exact: true });
  await englishToggle.or(projectName).first().waitFor();
  if (await englishToggle.isVisible()) await englishToggle.click();
  await projectName.waitFor();
}

/** Browser-generated, local-only red/blue source videos with audible test tones. */
export async function importTestVideos(page: Page) {
  const sources = await page.evaluate(async () => {
    const files: { name: string; data: string }[] = [];
    for (const [name, color, frequency] of [["red", "#ff0000", 440], ["blue", "#0000ff", 660]] as const) {
      const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
      const context = canvas.getContext("2d")!;
      const stream = canvas.captureStream(30);
      const audio = new AudioContext(); await audio.resume();
      const oscillator = audio.createOscillator(); oscillator.frequency.value = frequency;
      const gain = audio.createGain(); gain.gain.value = 0.1;
      const destination = audio.createMediaStreamDestination();
      oscillator.connect(gain).connect(destination); oscillator.start();
      destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8,opus" });
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      const stopped = new Promise<void>((resolve, reject) => {
        recorder.onstop = () => resolve();
        recorder.onerror = () => reject(new Error("Could not record browser test media"));
      });
      let frame = 0;
      const draw = () => { context.fillStyle = color; context.fillRect(0, 0, 320, 180); frame = requestAnimationFrame(draw); };
      try {
        draw(); recorder.start(100);
        await new Promise((resolve) => setTimeout(resolve, 2100));
        recorder.stop(); await stopped;
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onerror = () => reject(new Error("Could not read browser test media"));
          reader.readAsDataURL(new Blob(chunks, { type: "video/webm" }));
        });
        files.push({ name: `${name}.webm`, data });
      } finally {
        cancelAnimationFrame(frame);
        if (recorder.state !== "inactive") recorder.stop();
        oscillator.stop(); stream.getTracks().forEach((track) => track.stop()); await audio.close();
      }
    }
    return files;
  });
  const files = sources.map((source) => ({ name: source.name, mimeType: "video/webm", buffer: Buffer.from(source.data, "base64") }));
  await page.locator('input[type="file"][accept^="video/"]').setInputFiles(files);
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
  return files;
}

export function makeWaveFile(seconds = 3, frequency = 440): Buffer {
  const rate = 24000;
  const samples = Math.round(rate * seconds);
  const data = Buffer.alloc(44 + samples * 2);
  data.write("RIFF", 0); data.writeUInt32LE(data.length - 8, 4); data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write("data", 36); data.writeUInt32LE(data.length - 44, 40);
  for (let index = 0; index < samples; index++) data.writeInt16LE(Math.round(Math.sin(index * 2 * Math.PI * frequency / rate) * 5000), 44 + index * 2);
  return data;
}
