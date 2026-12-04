// Drives /dev/audio in headless Chromium with a fake microphone that plays public/sample/meeting.wav, and checks the
// capture pipeline end to end: AudioWorklet frames, 16 kHz chunks, spacing, level, replay pace, clean stop.
//
//   npm run dev                      (in another terminal; /dev/audio only exists outside production builds)
//   node scripts/probe-audio.mjs [baseUrl]
//
// Tab capture cannot be automated meaningfully; it is covered by unit tests and the manual checklist in docs/progress.md.
import { chromium } from "@playwright/test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const base = process.argv[2] ?? "http://localhost:3000";
const wav = resolve(dirname(fileURLToPath(import.meta.url)), "../public/sample/meeting.wav");

let failures = 0;
const check = (ok, label, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
};

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${wav}`,
    "--autoplay-policy=no-user-gesture-required",
  ],
});
const context = await browser.newContext({ permissions: ["microphone"] });
const page = await context.newPage();
const consoleErrors = [];
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push(String(e)));

await page.goto(`${base}/dev/audio`, { waitUntil: "networkidle", timeout: 120_000 });
const snap = () => page.evaluate(() => window.__audioProbe ?? null);

// ---- microphone -------------------------------------------------------------------------------------------------
await page.getByTestId("start-mic").click();
let maxPeak = 0;
for (let i = 0; i < 14; i++) {
  await page.waitForTimeout(250);
  const s = await snap();
  maxPeak = Math.max(maxPeak, s?.sources?.mic?.peak ?? 0);
}
const mic = (await snap())?.sources?.mic;
console.log("mic:", JSON.stringify(mic));
check(!!mic && mic.chunks >= 10, "mic delivers chunks", `${mic?.chunks} chunks in ~3.5 s`);
check(mic?.contextRate === 16000 || mic?.contextRate === 48000, "context rate is 16000 or 48000", `${mic?.contextRate} Hz`);
check(mic?.lastSamples === 3200, "every chunk is 3200 samples (200 ms at 16 kHz)", `${mic?.lastSamples}`);
check(mic && Math.abs(mic.lastDurationMs - 200) < 5, "chunk duration is ~200 ms", `${mic?.lastDurationMs?.toFixed(1)} ms`);
const avgGap = mic && mic.gapCount ? mic.gapSumMs / mic.gapCount : NaN;
check(avgGap > 170 && avgGap < 230, "chunks are spaced ~200 ms apart on the capture clock", `${avgGap.toFixed(1)} ms`);
check(maxPeak > 0.05, "the fake mic's audio reaches the chunks (non-silent)", `peak ${maxPeak.toFixed(2)}`);

// ---- stop: clean, flushed, no more chunks -------------------------------------------------------------------------
await page.getByTestId("stop").click();
await page.waitForTimeout(600);
const afterStop = (await snap())?.sources?.mic?.chunks ?? 0;
await page.waitForTimeout(800);
const later = (await snap())?.sources?.mic?.chunks ?? 0;
check((await snap())?.state === "ended", "state is ended after Stop");
check(afterStop === later, "no chunks arrive after Stop", `${afterStop} -> ${later}`);
check(((await snap())?.errors ?? []).length === 0, "Stop raises no errors", JSON.stringify((await snap())?.errors));

// ---- replay: same pipeline, real-time pace -------------------------------------------------------------------------
await page.getByTestId("start-replay").click();
await page.waitForTimeout(5000);
const rep = (await snap())?.sources?.mic;
console.log("replay:", JSON.stringify(rep));
const audioMs = rep ? rep.samples / 16 : 0;
check(!!rep && rep.chunks >= 15, "replay delivers chunks", `${rep?.chunks}`);
check(audioMs > 3500 && audioMs < 5600, "replay runs at real-time pace (~5 s of audio in ~5 s)", `${audioMs.toFixed(0)} ms of audio`);
check(rep?.lastSamples === 3200, "replay chunks are also 3200 samples", `${rep?.lastSamples}`);
await page.getByTestId("stop").click();
await page.waitForTimeout(500);

// ---- hygiene -------------------------------------------------------------------------------------------------------
check(consoleErrors.length === 0, "no console or page errors", consoleErrors.join(" | ").slice(0, 300));

await browser.close();
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
