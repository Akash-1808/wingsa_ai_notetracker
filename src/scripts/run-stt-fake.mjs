// Starts ../stt-server in scripted mode: it replays the demo meeting against the audio clock, no model and no GPU.
// Used by the Playwright whisper spec, and by hand to try STT_PROVIDER=whisper locally:
//
//   npm run stt:fake        (then, in .env.local: STT_PROVIDER=whisper, WHISPER_WS_URL=ws://localhost:8766/ws)
//
// Settings come from the environment first, then src/.env.local (so the token secret matches the Next app).
//   STT_FAKE_PORT (8766)   ALLOWED_ORIGINS (http://localhost:3000)   STT_TOKEN_SECRET (from .env.local)
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const src = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sttDir = resolve(src, "../stt-server");

function readEnvFile(path) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/\s+#.*$/, "").replace(/^["']|["']$/g, "");
  }
  return out;
}

const fileEnv = readEnvFile(resolve(src, ".env.local"));
const secret = process.env.STT_TOKEN_SECRET || fileEnv.STT_TOKEN_SECRET;
if (!secret || secret.length < 32) {
  console.error("stt:fake needs STT_TOKEN_SECRET (32+ characters) in the environment or src/.env.local.");
  process.exit(1);
}

const python = resolve(sttDir, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python");
if (!existsSync(python)) {
  console.error(`No Python environment at ${python}. See stt-server/README.md (Quick start).`);
  process.exit(1);
}

const port = process.env.STT_FAKE_PORT || "8766";
const child = spawn(python, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", port], {
  cwd: sttDir,
  stdio: "inherit",
  env: {
    ...process.env,
    ENGINE: "scripted",
    DIARIZE_BACKEND: "fake",
    SCRIPT_PATH: resolve(src, "fixtures/transcript.json"),
    STT_TOKEN_SECRET: secret,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || "http://localhost:3000",
  },
});

const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
