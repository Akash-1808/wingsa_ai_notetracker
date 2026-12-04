// Demo backup: writes a finished meeting (fixture transcript + fixture notes) straight into the meeting store and
// prints its link. Use it when the live path fails on stage: the notes page needs no microphone, STT or LLM.
//
//   npm run backup-notes
//
// File storage only. For Postgres, POST the fixture to /api/meetings instead.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { nanoid } from "nanoid";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Minimal .env reader: KEY=value, `#` starts a comment, process env wins. */
function readEnvFile(path) {
  const out = {};
  try {
    for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
      const m = raw.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      out[m[1]] = m[2].replace(/\s+#.*$/, "").replace(/^["']|["']$/g, "");
    }
  } catch {
    /* no env file: defaults */
  }
  return out;
}

const env = { ...readEnvFile(resolve(root, ".env.local")), ...process.env };
const dataDir = resolve(root, env.DATA_DIR || ".data");
const baseUrl = (env.PUBLIC_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");

if (env.STORAGE === "postgres") {
  console.error("backup-notes writes to the file store only (STORAGE=file).");
  process.exit(1);
}

const transcript = JSON.parse(readFileSync(resolve(root, "fixtures/transcript.json"), "utf8"));
const notes = JSON.parse(readFileSync(resolve(root, "fixtures/notes.json"), "utf8"));

const lines = transcript.lines.map((l, i) => ({
  id: `fx-${String(i + 1).padStart(2, "0")}`,
  source: "mic",
  speakerKey: `spk:${l.speaker}`,
  speaker: transcript.speakers[String(l.speaker)],
  startMs: Math.round(l.startSec * 1000),
  endMs: Math.round(l.endSec * 1000),
  text: l.text,
  isFinal: true,
}));

const speakers = Object.fromEntries(Object.entries(transcript.speakers).map(([k, v]) => [`spk:${k}`, v]));
const id = nanoid();
const record = {
  id,
  createdAt: new Date().toISOString(),
  title: transcript.title,
  durationMs: lines.at(-1).endMs,
  transcript: lines,
  speakers,
  highlights: [{ id: nanoid(10), timestampMs: notes.decisions[0].timestampMs }],
  status: "ready",
  notes,
  notesError: null,
  timings: { summarizeMs: 0 },
};

const dir = resolve(dataDir, "meetings");
mkdirSync(dir, { recursive: true });
const tmp = resolve(dir, `${id}.json.tmp`);
writeFileSync(tmp, JSON.stringify(record, null, 2));
renameSync(tmp, resolve(dir, `${id}.json`));

console.log(`${baseUrl}/n/${id}`);
