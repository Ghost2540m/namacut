import { test, expect, type Page } from "@playwright/test";
import { importTestVideos, openTestEditor } from "./helpers/editor-fixtures";

async function importGappedVideo(page: Page) {
  const data = await page.evaluate(async () => {
    const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 180;
    const context = canvas.getContext("2d")!, stream = canvas.captureStream(30), audio = new AudioContext();
    await audio.resume();
    const oscillator = audio.createOscillator(), gain = audio.createGain(), destination = audio.createMediaStreamDestination();
    oscillator.frequency.value = 440; oscillator.connect(gain).connect(destination);
    destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    const chunks: Blob[] = [], recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8,opus" });
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise<void>((resolve, reject) => { recorder.onstop = () => resolve(); recorder.onerror = () => reject(new Error("Could not create silence fixture")); });
    let frame = 0;
    const draw = () => { context.fillStyle = "#cf312e"; context.fillRect(0, 0, canvas.width, canvas.height); frame = requestAnimationFrame(draw); };
    try {
      const now = audio.currentTime;
      gain.gain.setValueAtTime(.15, now); gain.gain.setValueAtTime(0, now + 1); gain.gain.setValueAtTime(.15, now + 2.2);
      oscillator.start(); draw(); recorder.start(100);
      await new Promise((resolve) => setTimeout(resolve, 3400)); recorder.stop(); await stopped;
      return await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.onerror = () => reject(reader.error); reader.readAsDataURL(new Blob(chunks, { type: "video/webm" })); });
    } finally { cancelAnimationFrame(frame); if (recorder.state !== "inactive") recorder.stop(); oscillator.stop(); stream.getTracks().forEach((track) => track.stop()); await audio.close(); }
  });
  await page.locator('input[type="file"][accept^="video/"]').setInputFiles({ name: "speech-with-pause.webm", mimeType: "video/webm", buffer: Buffer.from(data, "base64") });
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(1);
}

async function importCaptions(page: Page) {
  await page.getByLabel("SRT subtitle file", { exact: true }).setInputFiles({ name: "speech.srt", mimeType: "application/x-subrip", buffer: Buffer.from("1\n00:00:00,300 --> 00:00:00,800\nFirst sentence\n\n2\n00:00:02,500 --> 00:00:03,200\nSecond sentence\n") });
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(2);
}

function pulseWave() {
  const rate = 16000, length = rate * 3, buffer = Buffer.alloc(44 + length * 2);
  buffer.write("RIFF", 0); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write("data", 36); buffer.writeUInt32LE(length * 2, 40);
  for (let index = 0; index < length; index++) {
    const time = index / rate, phase = time - Math.floor(time * 2) / 2;
    const value = time >= .5 && phase < .08 ? Math.sin(index * 2 * Math.PI * 180 / rate) * .5 * Math.exp(-phase * 25) : 0;
    buffer.writeInt16LE(Math.round(value * 32767), 44 + index * 2);
  }
  return buffer;
}

test("real source silence is reviewed before one undoable ripple edit, and stale drafts cannot apply", async ({ page }) => {
  await openTestEditor(page); await importGappedVideo(page); await importCaptions(page);
  await page.locator(".analysis-silence summary").click();
  await page.getByRole("button", { name: "Find silence suggestions", exact: true }).click();
  await expect(page.locator(".analysis-cut-draft")).toContainText("Review silence suggestions");
  await expect(page.getByRole("checkbox", { name: "Select removal range 1", exact: true })).toBeChecked();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(1);
  const apply = page.getByRole("button", { name: "Apply selected silence removals", exact: true });
  await page.getByRole("checkbox", { name: "Select removal range 1", exact: true }).uncheck(); await expect(apply).toBeDisabled();
  await page.getByRole("checkbox", { name: "Select removal range 1", exact: true }).check(); await apply.click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
  const secondStart = Number(await page.getByRole("spinbutton", { name: "Subtitle 2 start", exact: true }).inputValue());
  expect(secondStart).toBeGreaterThan(1); expect(secondStart).toBeLessThan(2);
  await expect(page.locator(".editor-asset")).toHaveCount(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(1);
  await expect(page.getByRole("spinbutton", { name: "Subtitle 2 start", exact: true })).toHaveValue("2.5");
  await page.getByRole("button", { name: "Find silence suggestions", exact: true }).click();
  await expect(apply).toBeEnabled();
  await page.getByRole("textbox", { name: "Project name", exact: true }).fill("Changed after analysis");
  await expect(apply).toBeDisabled();
  await expect(page.locator(".analysis-cut-draft")).toContainText("The project changed");
});

test("transcript text corrections preserve video; reviewed cue cuts ripple and Undo restores timing", async ({ page }) => {
  await openTestEditor(page); await importTestVideos(page); await importCaptions(page);
  await page.locator(".analysis-transcript summary").click();
  await page.getByRole("textbox", { name: "Transcript cue 1 text", exact: true }).fill("Corrected sentence");
  await page.getByRole("button", { name: "Save transcript text 1", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("Corrected sentence");
  await page.getByRole("checkbox", { name: "Select transcript cue 1", exact: true }).check();
  await page.getByRole("button", { name: "Review selected transcript cuts", exact: true }).click();
  await expect(page.locator(".analysis-cut-draft")).toContainText("Review transcript cuts");
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
  await page.getByRole("button", { name: "Apply transcript cuts", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(3);
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(1);
  await expect(page.getByRole("spinbutton", { name: "Subtitle 1 start", exact: true })).toHaveValue("2");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
  await expect(page.locator(".editor-subtitle-row")).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: "Subtitle 1 text", exact: true })).toHaveValue("Corrected sentence");
});

test("filler-word cuts require timed or isolated transcript evidence and review before applying", async ({ page }) => {
  await openTestEditor(page); await importTestVideos(page); await importCaptions(page);
  await page.locator(".analysis-transcript summary").click();
  await page.getByRole("textbox", { name: "Transcript cue 1 text", exact: true }).fill("Um…");
  await page.getByRole("button", { name: "Save transcript text 1", exact: true }).click();
  await page.getByRole("button", { name: "Suggest filler-word cuts", exact: true }).click();
  await expect(page.locator(".analysis-cut-draft")).toContainText("Review filler-word suggestions");
  await expect(page.getByRole("checkbox", { name: "Select removal range 1", exact: true })).toBeChecked();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
  const apply = page.getByRole("button", { name: "Apply selected filler cuts", exact: true });
  await page.getByRole("button", { name: "Audition removal range 1", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select removal range 1", exact: true }).uncheck(); await expect(apply).toBeDisabled();
  await page.getByRole("checkbox", { name: "Select removal range 1", exact: true }).check(); await apply.click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(3);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".editor-timeline-clip")).toHaveCount(2);
});

test("detected audio onsets and explicitly manual BPM grids become persistent editable beat markers", async ({ page }) => {
  await openTestEditor(page); await importTestVideos(page);
  await page.locator('input[type="file"][accept^="audio/"]').setInputFiles({ name: "pulses.wav", mimeType: "audio/wav", buffer: pulseWave() });
  await expect(page.locator(".editor-layer")).toHaveCount(1);
  await page.locator(".analysis-beats summary").click();
  await page.getByRole("combobox", { name: "Beat analysis source", exact: true }).selectOption({ label: "Layer 1: pulses.wav" });
  await page.getByRole("button", { name: "Analyze audio beats", exact: true }).click();
  await expect(page.locator(".analysis-beat-draft")).toContainText("Detected onset candidates");
  await expect(page.getByRole("checkbox", { name: /^Select beat marker / })).toHaveCount(5);
  await page.getByRole("checkbox", { name: "Select beat marker 1", exact: true }).uncheck();
  await page.getByRole("button", { name: "Replace beat markers", exact: true }).click();
  await expect(page.locator(".analysis-beats summary")).toContainText("4 / 2000");
  await page.getByRole("spinbutton", { name: "Manual BPM", exact: true }).fill("120");
  await page.getByRole("spinbutton", { name: "Manual grid offset", exact: true }).fill("0.25");
  await page.getByRole("button", { name: "Preview manual beat grid", exact: true }).click();
  await expect(page.locator(".analysis-beat-draft")).toContainText("Manual grid draft");
  await page.getByRole("button", { name: "Replace beat markers", exact: true }).click();
  await expect(page.locator(".analysis-beats summary")).not.toContainText("0 / 2000");
  const summary = await page.locator(".analysis-beats summary").innerText();
  await expect(page.locator(".editor-save-state")).toHaveText("Saved in browser");
  await page.reload(); await expect(page.locator(".analysis-beats summary")).toHaveText(summary);
  await page.locator(".analysis-beats summary").click();
  await page.getByRole("button", { name: "Clear all beat markers", exact: true }).click();
  await expect(page.locator(".analysis-beats summary")).toContainText("0 / 2000");
});
