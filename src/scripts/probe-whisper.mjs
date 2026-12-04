// Drives the real app in headless Chromium with a fake microphone that plays a WAV file, and prints what the live
// transcript shows, the first-words lag badge, and the notes link. Use it to try STT_PROVIDER=whisper against a real
// stt-server (M10 step 2) without a person talking.
//
//   node scripts/probe-whisper.mjs <file.wav> [baseUrl] [seconds]
//
// The app must already run with STT_PROVIDER=whisper (npm run dev, or npm run start). The WAV should be 16-bit PCM.
import { chromium } from "@playwright/test";
import { resolve } from "node:path";

const wav = process.argv[2] ? resolve(process.argv[2]) : null;
const base = process.argv[3] ?? "http://localhost:3000";
if (!wav) {
  console.error("usage: node scripts/probe-whisper.mjs <file.wav> [baseUrl] [seconds]");
  process.exit(2);
}
const listenSec = Number(process.argv[4] ?? 30);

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
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

const t0 = Date.now();
await page.goto(`${base}/record?sources=mic&debug=1`);
await page.getByTestId("connection").waitFor();
await page.waitForFunction(() => document.querySelector('[data-testid="connection"]')?.getAttribute("data-connection") === "live", null, { timeout: 60_000 });
console.log(`live after ${((Date.now() - t0) / 1000).toFixed(1)} s`);

await page.waitForTimeout(listenSec * 1000);
const rows = await page.locator('[data-testid="transcript-line"]').evaluateAll((els) =>
  els.map((e) => `${e.dataset.final === "true" ? "FINAL " : "interim"} ${e.textContent}`),
);
const lag = await page.getByTestId("lag-badge").textContent();
console.log(`\n${rows.length} rows:`);
for (const r of rows) console.log("  " + r);
console.log(`\n${lag}`);

const stopAt = Date.now();
await page.getByTestId("stop").click();
await page.getByTestId("notes-link-card").waitFor({ timeout: 60_000 });
console.log(`Stop to link card: ${((Date.now() - stopAt) / 1000).toFixed(1)} s`);
console.log(`link: ${(await page.getByTestId("notes-url").textContent())?.trim()}`);
console.log(`shown: ${(await page.getByTestId("stop-to-notes").textContent())?.trim()}`);
if (errors.length) console.log(`\npage errors:\n  ${errors.join("\n  ")}`);

await browser.close();
