// Calls the real notes LLM once with the 5-minute fixture transcript and reports validity and timing.
// Uses the configured Gemini or Anthropic provider (environment or .env.local); the key is never printed.
//
//   npm run smoke:llm
//
// Exit code: 0 notes valid and under 10 s, 1 invalid or failed, 2 skipped (no key), 3 valid but slower than 10 s.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TARGET_MS = 10_000;

// .env.local into process.env (real environment wins), then the app's own env parser sees it.
const envPath = resolve(root, ".env.local");
if (existsSync(envPath)) {
  for (const raw of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/\s+#.*$/, "").replace(/^["']|["']$/g, "");
  }
}

const provider = process.env.LLM_PROVIDER;
const keyName = provider === "gemini" ? "GEMINI_API_KEY" : provider === "anthropic" ? "ANTHROPIC_API_KEY" : null;
if (!keyName || !process.env[keyName]) {
  console.error("SKIP  Configure LLM_PROVIDER and its server API key in src/.env.local. Nothing was called.");
  process.exit(2);
}

const { getEnv } = await import("../lib/env.ts");
const { createNotesLlm } = await import("../lib/notes/factory.ts");
const { summarize } = await import("../lib/notes/summarize.ts");

const env = getEnv();
const fixture = JSON.parse(readFileSync(resolve(root, "fixtures/transcript.json"), "utf8"));
const transcript = fixture.lines.map((l, i) => ({
  id: `fx-${String(i + 1).padStart(2, "0")}`,
  source: "mic",
  speakerKey: `spk:${l.speaker}`,
  speaker: fixture.speakers[String(l.speaker)],
  startMs: Math.round(l.startSec * 1000),
  endMs: Math.round(l.endSec * 1000),
  text: l.text,
  isFinal: true,
}));

console.log(`provider ${provider}, model ${provider === "gemini" ? env.GEMINI_MODEL : env.LLM_MODEL}, ${transcript.length} lines`);
const t0 = performance.now();
const result = await summarize({ transcript, timings: {} }, createNotesLlm(env), {
  onAttemptFailed: (n, e) => console.error(`attempt ${n} failed: ${e instanceof Error ? e.message : "unknown error"}`),
});
const ms = Math.round(performance.now() - t0);

const notes = result.notes;
const ok = result.status === "ready" && notes && notes.summary.length > 0;
console.log(`status ${result.status} in ${ms} ms (target < ${TARGET_MS} ms)`);
if (notes) {
  console.log(`summary ${notes.summary.length} chars, ${notes.decisions.length} decisions, ${notes.actionItems.length} action items, ${result.highlights.length} highlights`);
  for (const a of notes.actionItems) console.log(`  - ${a.task} | ${a.owner ?? "?"} | ${a.due ?? "-"}`);
}
if (!ok) {
  console.error(`FAIL  ${result.notesError ?? "no notes"}`);
  process.exit(1);
}
if (ms > TARGET_MS) {
  console.error("SLOW  valid notes but over the 10 s target; inspect provider latency and prompt size.");
  process.exit(3);
}
console.log("PASS");
