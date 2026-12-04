# Meeting Notes: Implementation Plan v2 (single build, one pass)

**Status:** Ready to build. No code written yet.
**Replaces:** [`implementation-plan.md`](./implementation-plan.md) (v1, the 4-person team split). v1 stays as background; where they differ, **v2 wins**.
**Story:** [`story.md`](./story.md) | **Progress:** [`progress.md`](./progress.md) | **Agent rules:** [`../AGENT.md`](../AGENT.md)

**User-approved extension:** Gemini is an additional notes provider for summaries, decisions, action items and
timestamped highlights, including live highlights while recording. Mock remains the offline default. Set
`LLM_PROVIDER=gemini`, a server-only `GEMINI_API_KEY` and `GEMINI_MODEL=gemini-3.1-flash-lite`.
The free tier has quotas and data-use terms; see [`../src/README.md`](../src/README.md).

## What changed from v1

| v1 | v2 | Why |
|---|---|---|
| 4 people, 4 folders, spikes in parallel | One builder (a person or a coding agent), milestones M0 to M11 in order | The whole thing can be built in one pass with no hand-offs |
| STT provider unknown (Azure / Deepgram / AssemblyAI / Whisper) | **Self-hosted Whisper**, served by our own streaming service `stt-server/` (Python, FastAPI, faster-whisper) | Team decision, 2026-12-04 |
| Provider diarization | Our own **online speaker clustering** (Silero VAD segments + ECAPA speaker embeddings) inside `stt-server/` | Whisper has no diarization, and the stage demo is two people on one mic |
| Provider-issued browser tokens | Next.js signs a **60 s HMAC token**; `stt-server` verifies it with the same secret | No vendor token service; the browser still never holds a long-lived secret |
| 8 open questions block the start | Every open question has a **default** and a **swap point** (section 3) | Nothing blocks the build |
| Real STT and LLM needed to see anything work | **Mock mode is the default**: browser mock STT, `stt-server` scripted mode, mock LLM, file storage | The full demo path runs and is tested offline, with no model downloads or keys |
| AudioWorklet did resample and PCM16 | Worklet only batches float frames; resample and PCM16 run in a tested TypeScript module | The math gets unit tests |
| LLM returns `timestampMs` | LLM returns a **line number**; the server maps it to `lineId` and `timestampMs` | Every action item links to a real line |
| Stretch S1 to S4 at the end | S1 (highlight) is in the core build; S2 to S4 are M11. S4 (languages) is cheap now because Whisper is multilingual | |

### Definition of "built in one go"

The build is done when **M0 to M9 pass without API keys, GPUs or model downloads**: in `src/`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run e2e` and `npm run build` are green; in `stt-server/`, `pytest` is green. Items that need the real Whisper model, a GPU host, the Claude key or the stage laptop are in M10 and listed in [`progress.md`](./progress.md) under "Needs keys / needs hardware", each with a script or checklist ready.

---

## 1. Architecture

```
                       BROWSER (Next.js client, Chrome / Edge only)
 ┌───────────────────────────────────────────────────────────────────────────┐
 │ [Mic getUserMedia]  [Tab getDisplayMedia]  [Replay: sample audio]         │
 │          └──────────────┬──────────────────────┘     lib/audio            │
 │                         ▼                                                 │
 │   AudioContext(16 kHz) -> AudioWorkletNode "capture-processor"            │
 │   (one node per source, mono, posts ~200 ms Float32 frames)               │
 │                         ▼                                                 │
 │   resample.ts (to 16 kHz if needed) -> pcm16.ts -> AudioChunk             │
 │                         ▼                                                 │
 │   SttProvider (one connection per source)          lib/stt                │
 │     MockSttProvider    : in-browser scripted transcript (UI dev, e2e)     │
 │     WhisperProvider    : WebSocket to stt-server, HMAC token              │
 │     ResilientProvider  : reconnect + resume + 10 s audio ring buffer      │
 │                         ▼ SttResult                                       │
 │   TranscriptEngine: interim->final by segmentId, speaker map, lag stats,  │
 │   IndexedDB persistence                              lib/transcript       │
 │                         ▼                                                 │
 │   RecordingSession (framework-free orchestrator)     lib/session          │
 │                         ▼                                                 │
 │   React UI: /, /record                                app, components     │
 └──────┬───────────────────────────────────┬────────────────────────────────┘
        │ POST /api/stt-token               │ wss://stt.<host>/ws
        │ POST /api/meetings                │ (token in first message,
        │ POST /api/meetings/[id]/summarize │  then PCM16 binary frames)
        ▼                                   ▼
 ┌────────────────────────────────┐  ┌───────────────────────────────────┐
 │ NEXT.JS SERVER (src/)          │  │ STT-SERVER (stt-server/), GPU host│
 │ /api/stt-token  signs 60 s HMAC│  │ FastAPI WebSocket /ws             │
 │ /api/meetings   store transcript│ │ per connection:                   │
 │ /api/meetings/[id]/summarize   │  │   PCM16 -> Silero VAD             │
 │   -> Claude (or mock)          │  │   -> faster-whisper: interim every│
 │ /n/[id] read-only notes page   │  │      600 ms, final at end of      │
 │ lib/notes  lib/storage         │  │      speech                       │
 └────────────────────────────────┘  │   -> ECAPA embedding -> online    │
                                     │      speaker clustering           │
   The two servers never call each   │ verifies the HMAC token           │
   other; they only share            └───────────────────────────────────┘
   STT_TOKEN_SECRET.
```

### 1.1 One sentence, end to end

1. The capture node posts ~200 ms of mono float audio. `resample.ts` brings it to 16 kHz (identity when the `AudioContext` already runs at 16 kHz), `pcm16.ts` converts it, and the chunk is tagged with `source` and `capturedAtMs`.
2. `WhisperProvider` sends the PCM16 bytes over the open WebSocket.
3. `stt-server` runs VAD on every 32 ms window. While someone is speaking it re-transcribes the current segment every 600 ms and sends an **interim** result. When VAD sees 500 ms of silence (or the segment reaches 12 s) it transcribes once more, filters hallucinations, assigns a speaker by embedding + clustering, and sends a **final** result with the same `segmentId`.
4. The engine replaces the grey interim line with the final one (same `id`), writes it to IndexedDB, and records lag.
5. Stop: capture stops, `finish` makes the server flush the open segment, the transcript is POSTed, then summarize is called. The link is shown with the measured Stop-to-notes time.
6. `/n/[id]` renders on the server. No edit controls, no login, works in a private window.

### 1.2 Key decisions (v2)

| Decision | Choice |
|---|---|
| Framework | Next.js 16 (App Router, TypeScript, Turbopack), React 19, Tailwind 4. App root is `venxa_ai_notetracker/src/` |
| STT | **Self-hosted Whisper** in `venxa_ai_notetracker/stt-server/`: Python 3.12, FastAPI + uvicorn, `faster-whisper` (CTranslate2) |
| Whisper model | `large-v3-turbo`, `float16` on a CUDA GPU (demo/deploy). `small.en` or `base.en`, `int8` on CPU (dev). Multilingual model needed for S4 |
| Streaming strategy | Server-side VAD segmentation with re-decoding: interim every 600 ms of new speech, final on 500 ms silence or 12 s max |
| VAD | `silero-vad` (`VADIterator`, 512-sample windows); `EnergyVad` for tests and as fallback |
| Diarization | Speaker embedding per final segment (SpeechBrain ECAPA, 192-d) + online cosine clustering per recording session; only when one source is recorded |
| Two-source labels | Source is the label: mic = "You", tab = "Remote" (no diarization) |
| Browser → STT auth | Next.js `/api/stt-token` signs `{sid, src, exp}` with `STT_TOKEN_SECRET` (HMAC-SHA256, 60 s); `stt-server` verifies on the first message and checks `Origin` |
| Live audio | `AudioWorklet` frames, PCM16 at 16 kHz in TS. Never `MediaRecorder` on the live path |
| Notes LLM | Mock by default; real: **Claude Opus 5.5** (`claude-opus-5-5`) via `@anthropic-ai/sdk` `messages.parse` + `zodOutputFormat`, `effort: "low"` |
| Storage | `file` (`.data/meetings/<id>.json`) locally; `postgres` via `DATABASE_URL` when deployed |
| Browser persistence | IndexedDB via `idb`, written on every final line, restored on reload |
| IDs | `nanoid()` (21 chars) |
| Notes page | Server component, anchors for jump links, zero client JS required |

---

## 2. Folder layout (create exactly this)

```
venxa_ai_notetracker/
├── AGENT.md
├── docs/
├── src/                                   Next.js 16 app (package.json here)
│   ├── package.json, next.config.ts, tsconfig.json, vitest.config.ts, playwright.config.ts
│   ├── .env.example
│   ├── public/
│   │   ├── worklets/capture-processor.js
│   │   └── sample/meeting.wav             replay audio (placeholder by script; real file later)
│   ├── scripts/
│   │   ├── make-sample-wav.mjs            60 s placeholder WAV (tones + silence)
│   │   ├── run-stt-fake.mjs               starts stt-server in scripted mode (for e2e)
│   │   ├── smoke-llm.mjs                  needs ANTHROPIC_API_KEY
│   │   └── make-backup-notes.mjs          finished notes link from the fixture (demo backup)
│   ├── types/shared.ts
│   ├── fixtures/
│   │   ├── transcript.json                ~5-minute, 2-speaker meeting (also read by stt-server scripted mode)
│   │   ├── notes.json
│   │   └── transcriptStream.ts
│   ├── lib/
│   │   ├── env.ts  errors.ts  browser-support.ts
│   │   ├── audio/      resample.ts  pcm16.ts  capture.ts  replay.ts  constraints.ts
│   │   ├── stt/        provider.ts  mock.ts  whisper.ts  whisper-protocol.ts  resilient.ts
│   │   │               token-client.ts  token.ts (server-only HMAC signing)
│   │   ├── transcript/ engine.ts  speakers.ts  lag.ts  persist.ts
│   │   ├── session/recorder.ts
│   │   ├── notes/      schema.ts  prompt.ts  llm.ts  mock-llm.ts  anthropic-llm.ts  summarize.ts
│   │   └── storage/    store.ts  file-store.ts  pg-store.ts  ids.ts
│   ├── app/
│   │   ├── layout.tsx  globals.css  page.tsx
│   │   ├── record/page.tsx
│   │   ├── n/[id]/page.tsx  n/[id]/not-found.tsx
│   │   └── api/
│   │       ├── stt-token/route.ts
│   │       ├── meetings/route.ts
│   │       ├── meetings/[id]/summarize/route.ts
│   │       ├── meetings/[id]/ask/route.ts          (S3, optional)
│   │       └── health/route.ts
│   ├── components/  RecordControls  TranscriptView  TranscriptLineRow  SpeakerName  StatusBanner
│   │                ErrorBanner  LagBadge  NotesLinkCard  HighlightButton  ResumeDialog (.tsx)
│   ├── hooks/useRecordingSession.ts
│   └── tests/  unit/…  e2e/demo-path.spec.ts  replay.spec.ts  notes-page.spec.ts  resume.spec.ts
│                       e2e/whisper-protocol.spec.ts
└── stt-server/                            self-hosted Whisper streaming service
    ├── pyproject.toml                     project metadata, pytest config
    ├── requirements.txt                   core: fastapi, uvicorn[standard], numpy (enough for tests + scripted mode)
    ├── requirements-ml.txt                faster-whisper, silero-vad, speechbrain, torch, torchaudio
    ├── .env.example
    ├── Dockerfile                         CPU image
    ├── Dockerfile.gpu                     CUDA 12 + cuDNN 9 image
    ├── Caddyfile.example                  TLS (wss) reverse proxy
    ├── app/
    │   ├── main.py                        FastAPI app: GET /health, WS /ws
    │   ├── config.py                      env settings
    │   ├── auth.py                        HMAC token verify, Origin check
    │   ├── protocol.py                    message models (pydantic)
    │   ├── session.py                     per-connection loop, backpressure, resume registry
    │   ├── engines/
    │   │   ├── base.py                    SegmentEngine protocol
    │   │   ├── scripted.py                ScriptedEngine (reads src/fixtures/transcript.json)
    │   │   └── whisper_engine.py          VAD + transcriber + filter + diarizer
    │   ├── vad.py                         SileroVad, EnergyVad
    │   ├── transcriber.py                 FasterWhisperTranscriber, FakeTranscriber
    │   ├── diarizer.py                    OnlineDiarizer, EcapaEmbedder, FakeEmbedder
    │   ├── filters.py                     hallucination filter
    │   └── prefetch.py                    downloads model weights (used by Docker build)
    ├── scripts/smoke_stream.py            streams an audio file to a running server, prints results + timings
    └── tests/  test_auth.py  test_protocol.py  test_whisper_engine.py  test_diarizer.py
                test_filters.py  test_scripted.py  test_ws.py
```

Run Node commands from `src/`, Python commands from `stt-server/`. `meetings/` at the root is not used by the app.

---

## 3. Defaults for v1's open questions

| # | v1 question | v2 answer | Swap point |
|---|---|---|---|
| 1 | Which STT provider? | **Self-hosted Whisper** (decided). `STT_PROVIDER=mock` stays for UI dev and most tests | `lib/stt/provider.ts` factory |
| 2 | Browser tokens? | Our own HMAC token (section 5.6). No relay needed: the browser connects straight to `stt-server` | `lib/stt/token.ts`, `stt-server/app/auth.py` |
| 3 | Streaming diarization? | Our own: ECAPA embeddings + online clustering (section 5.8) | `app/diarizer.py` (`DIARIZE_BACKEND`) |
| 4 | LLM and region? | `LLM_PROVIDER=mock` for tests; `anthropic` + `claude-opus-5-5` for real | `LLM_MODEL`, `LLM_EFFORT`; another vendor = new `NotesLlm` class |
| 5 | Storage? | `file` locally; `postgres` + `DATABASE_URL` when deployed | `MeetingStore` interface |
| 6 | Sample audio? | Placeholder WAV by script; replace `src/public/sample/meeting.wav` with the provided file (anything `decodeAudioData` reads) | `NEXT_PUBLIC_SAMPLE_AUDIO` |
| 7 | Hackathon length? | Not needed for the build order | n/a |
| 8 | Stretch goals? | S1 in core; S2, S3, S4 in M11 | M11 |
| new | Where does Whisper run? | A GPU VM from the on-site credits (NVIDIA T4/L4 or better), Docker + Caddy for `wss://`. Dev on CPU. Backup: CPU server on the stage laptop **[verify host]** | `WHISPER_WS_URL` |

### 3.1 Environment variables

`src/.env.example`:

```bash
# Speech-to-text
STT_PROVIDER=mock                    # mock | whisper
WHISPER_WS_URL=ws://localhost:8765/ws   # wss://stt.<host>/ws when deployed
STT_TOKEN_SECRET=                    # 32+ random bytes, base64; SAME value as stt-server
STT_LANGUAGE=en                      # S4: overridden per recording from the UI; "auto" = detect

# Notes LLM
LLM_PROVIDER=mock                    # mock | anthropic | gemini
ANTHROPIC_API_KEY=
LLM_MODEL=claude-opus-5-5
LLM_EFFORT=low
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.1-flash-lite

# Storage
STORAGE=file                         # file | postgres
DATA_DIR=.data
DATABASE_URL=

# App
PUBLIC_BASE_URL=http://localhost:3000
ACTION_ITEMS_WEBHOOK_URL=            # S2, optional
NEXT_PUBLIC_SAMPLE_AUDIO=/sample/meeting.wav
```

`stt-server/.env.example`:

```bash
HOST=0.0.0.0
PORT=8765
STT_TOKEN_SECRET=                    # same value as src/.env.local
ALLOWED_ORIGINS=http://localhost:3000   # comma-separated
ENGINE=whisper                       # whisper | scripted
SCRIPT_PATH=../src/fixtures/transcript.json   # scripted mode only

WHISPER_BACKEND=faster-whisper       # faster-whisper | fake
WHISPER_MODEL=large-v3-turbo         # CPU dev: small.en / base.en
WHISPER_DEVICE=auto                  # cuda | cpu | auto
WHISPER_COMPUTE_TYPE=auto            # float16 on GPU, int8 on CPU
WHISPER_BEAM_SIZE=1
VAD_BACKEND=silero                   # silero | energy
DIARIZE_BACKEND=ecapa                # ecapa | fake | off
SPK_THRESHOLD=0.45                   # cosine similarity to join an existing speaker [tune in M10]
MAX_SPEAKERS=4
MIN_DIARIZE_SEC=1.0
INTERIM_EVERY_MS=600
ENDPOINT_SILENCE_MS=500
MAX_SEGMENT_SEC=12
MAX_SESSIONS=6                       # concurrent WebSocket connections
RESUME_TTL_SEC=120
MODEL_CACHE_DIR=./models
```

`src/lib/env.ts` parses with zod, imports `server-only`, and fails fast if `STT_PROVIDER=whisper` without `WHISPER_WS_URL` and a secret of at least 32 bytes (same for anthropic and postgres). `stt-server/app/config.py` does the same and refuses to start without the secret.

---

## 4. Contracts

### 4.1 `src/types/shared.ts`

Freeze after M1. Changes need a row under Decisions in `progress.md`.

```ts
export type AudioSource = "mic" | "tab";

export interface AudioChunk {
  source: AudioSource;
  pcm16: Int16Array;          // 16 kHz mono
  capturedAtMs: number;       // performance.now() at the START of the chunk
  durationMs: number;
}

export interface SttResult {
  source: AudioSource;
  segmentId: string;          // stable from first interim to final, unique per connection
  text: string;
  isFinal: boolean;
  startSec: number;           // seconds since this source's stream start
  endSec: number;
  speaker: number | null;     // diarization cluster id (finals only), null = unknown / not diarized
}

export interface TranscriptLine {
  id: string;                 // nanoid(10), stable from interim to final
  source: AudioSource;
  speakerKey: string;         // "mic", "tab", "spk:0", "spk:1" ... (raw identity)
  speaker: string;            // display name from the speaker map
  startMs: number;            // ms from recording start
  endMs: number;
  text: string;
  isFinal: boolean;
  lagMs?: number;
}

export type SpeakerMap = Record<string, string>;

export interface Highlight { id: string; timestampMs: number; label?: string }

export interface NoteRef { lineId: string; timestampMs: number }

export interface MeetingNotes {
  summary: string;
  decisions: ({ text: string } & NoteRef)[];
  actionItems: ({ task: string; owner: string | null; due: string | null } & NoteRef)[];
}

export type MeetingStatus = "pending" | "ready" | "transcript_only";

export interface MeetingRecord {
  id: string;
  createdAt: string;
  title: string;
  durationMs: number;
  transcript: TranscriptLine[];   // final lines only, speaker resolved
  speakers: SpeakerMap;
  highlights: Highlight[];
  status: MeetingStatus;
  notes: MeetingNotes | null;
  notesError: string | null;
  timings: { summarizeMs?: number };
}

export interface SttTokenResponse {
  provider: "mock" | "whisper";
  token?: string;             // HMAC token, 60 s
  expiresAt?: number;         // epoch ms
  wsUrl?: string;
}

export interface SttConnectOptions {
  sessionId: string;          // recording session id (same for all sources of one recording)
  source: AudioSource;
  language: string | null;    // null = auto-detect
  diarize: boolean;           // true only when exactly one source is recorded
  resume: boolean;            // true on reconnect: server re-attaches speaker clusters
}

export interface SttProvider {
  connect(opts: SttConnectOptions): Promise<void>;
  sendAudio(chunk: AudioChunk): void;
  finish(): Promise<void>;    // flush the open segment, wait for "finished" (max 3 s), close
  close(): void;              // hard close
  onResult(cb: (r: SttResult) => void): void;
  onError(cb: (e: AppError) => void): void;
  onStatus(cb: (s: "connecting" | "open" | "reconnecting" | "closed") => void): void;
}
```

`AppError` (`lib/errors.ts`): `class AppError extends Error { code: AppErrorCode; recoverable: boolean }` with codes

`UNSUPPORTED_BROWSER`, `MIC_PERMISSION_DENIED`, `MIC_NOT_FOUND`, `TAB_PERMISSION_DENIED`, `TAB_AUDIO_NOT_SHARED`, `CAPTURE_ENDED`, `DEVICE_CHANGED`, `STT_TOKEN_FAILED`, `STT_UNAVAILABLE`, `STT_BUSY`, `STT_CONNECTION_LOST`, `STT_GAVE_UP`, `SAVE_FAILED`, `NOTES_FAILED`, `REPLAY_LOAD_FAILED`

and `USER_MESSAGES: Record<AppErrorCode, { title: string; action: string }>` for the UI.

### 4.2 Whisper WebSocket protocol (`/ws`)

Browser → server:

| Message | Shape |
|---|---|
| 1st, text | `{"type":"start","token":"…","sessionId":"…","source":"mic","language":"en" \| null,"diarize":true,"resume":false,"sampleRate":16000}` |
| then binary | PCM16 little-endian, mono, 16 kHz, any length (we send ~200 ms = 6,400 bytes) |
| text | `{"type":"finish"}` flush and close |
| text | `{"type":"ping"}` optional keep-alive (every 10 s when no audio flows) |

Server → browser:

| Message | Shape |
|---|---|
| `ready` | `{"type":"ready","model":"large-v3-turbo","diarize":true}` |
| `result` | `{"type":"result","segmentId":"s7","isFinal":false,"text":"…","startSec":12.34,"endSec":14.10,"speaker":null}` |
| `finished` | `{"type":"finished"}` then close code 1000 |
| `error` | `{"type":"error","code":"AUTH_FAILED"\|"BAD_MESSAGE"\|"BUSY"\|"INTERNAL","message":"…"}` then close 4401 / 4400 / 4503 / 1011 |
| `pong` | `{"type":"pong"}` |

Rules: no audio is accepted before `start` is verified (close 4401 otherwise, within 5 s). `segmentId` values are unique per connection; on `resume` the server continues numbering from a new prefix (`r1-s0`…) so ids never collide. Times are seconds of audio received on **this connection**; the client adds its own offset after a reconnect.

### 4.3 Next.js API

| Route | Body / params | Returns | Errors |
|---|---|---|---|
| `POST /api/stt-token` | `{ sessionId, source }` | `SttTokenResponse` | 400 invalid; 429 over 30 calls/min per IP; 403 foreign `Origin` |
| `POST /api/meetings` | `{ title?, durationMs, transcript, speakers, highlights }` (zod, max 2 MB, max 5,000 lines, finals only) | `201 { id, url }` | 400, 413 |
| `POST /api/meetings/[id]/summarize` | none | `{ status, notes, highlights, notesError, summarizeMs }` | 404; idempotent if already `ready` |
| `POST /api/highlights` | `{ transcript: TranscriptLine[] }`, 1-100 final lines, max 256 KiB | `{ enabled, highlights: Highlight[] }`; disabled outside Gemini mode | 400, 403 foreign Origin, 413, 429 (2/min/IP and 6/min/process), 502 provider failure |
| `GET /n/[id]` | page | HTML | `notFound()` |
| `GET /api/health` | none | `{ ok, stt, llm, storage }` names only | |
| `POST /api/meetings/[id]/ask` (S3) | `{ question }` | `{ answer }` | |

`stt-server` `GET /health` → `{ ok, engine, model, device, diarize, sessions }`.

Gemini uses the official `@google/genai` SDK on the server with JSON Schema output, runtime Zod validation and a 20 s
request timeout. Full notes require `highlights: [{ label, line }]` (up to 8); base mock/Anthropic output keeps this
field optional for compatibility. All citations are validated before mapping to saved line IDs and timestamps.
AI highlight IDs are stable hashes of cited line IDs (`ai-` prefix), deduplicated and merged with manual marks.
The browser polls only during recording, after at least 3 final lines, at 60 s intervals with new speech, sending
the latest 100 final lines. Requests never overlap, time out after 25 s and are aborted on Stop/unmount. Live failure
is explicit and retries at the next interval; full notes retain the existing retry-once/transcript-only fallback.

Next.js 16 note: in route handlers and pages `params` is a `Promise` (`const { id } = await params`). `next.config.ts` sets `cacheComponents: false` (the scaffold turns it on; with it, `export const dynamic` and `runtime` are rejected and every request-time read needs Suspense, which this request-time app does not want). So: route handlers and the `/n/[id]` page export `dynamic = "force-dynamic"`; do **not** export `runtime` (Node.js is the default).

---

## 5. Implementation details for the tricky parts

### 5.1 Capture worklet (`src/public/worklets/capture-processor.js`)

```js
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frames = []; this.length = 0;
    this.target = Math.round(sampleRate * 0.2); // ~200 ms at the context rate
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];        // node is mono (channelCount 1, explicit)
    if (ch) {
      this.frames.push(ch.slice()); this.length += ch.length;
      if (this.length >= this.target) {
        const out = new Float32Array(this.length); let o = 0;
        for (const f of this.frames) { out.set(f, o); o += f.length; }
        this.port.postMessage(out, [out.buffer]);
        this.frames = []; this.length = 0;
      }
    }
    return true;
  }
}
registerProcessor("capture-processor", CaptureProcessor);
```

`capture.ts` per source: `new AudioContext({ sampleRate: 16000 })` (fall back to the default rate if construction throws), `addModule("/worklets/capture-processor.js")`, `createMediaStreamSource(stream)` → `AudioWorkletNode(ctx, "capture-processor", { channelCount: 1, channelCountMode: "explicit" })` → `GainNode` (gain 0) → `destination` (keeps the graph pulling without playing the mic back). On each message: `capturedAtMs = performance.now() - frameDurationMs`, then `downsampleTo16k(frame, ctx.sampleRate)` and `floatToPcm16`.

### 5.2 `resample.ts` and `pcm16.ts`

* `downsampleTo16k(input, inRate)`: identity at 16 kHz; otherwise box-filter average over each output sample's window (fractional positions). Stateless per chunk.
* `floatToPcm16(input)`: clamp to [-1, 1], `s < 0 ? s * 0x8000 : s * 0x7fff`, round.
* Tests: 1 kHz sine at 48 kHz for 200 ms → 3,200 samples, peak within 2%; 44.1 kHz → 3,200 ± 1; +1.0 → 32767, -1.0 → -32768, 2.0 clamped.

### 5.3 Tab capture and mic

```ts
const stream = await navigator.mediaDevices.getDisplayMedia({
  video: true,                      // required even for audio-only
  audio: { echoCancellation: false, noiseSuppression: false },
  preferCurrentTab: false, selfBrowserSurface: "exclude", systemAudio: "exclude",
} as DisplayMediaStreamOptions);
if (stream.getAudioTracks().length === 0) {
  stream.getTracks().forEach(t => t.stop());
  throw new AppError("TAB_AUDIO_NOT_SHARED");
}
stream.getVideoTracks().forEach(t => t.stop());
```

Mic constraints: `{ echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }`. `NotAllowedError` → `MIC_PERMISSION_DENIED` / `TAB_PERMISSION_DENIED`; `NotFoundError` → `MIC_NOT_FOUND`; `track.onended` → `CAPTURE_ENDED`; `devicechange` while the mic track is ended → `DEVICE_CHANGED`. `stop()` stops tracks, disconnects nodes, closes the context, and is safe to call twice.

### 5.4 Replay (`replay.ts`)

`fetch(NEXT_PUBLIC_SAMPLE_AUDIO)` → `decodeAudioData` → `AudioBufferSourceNode` → the same capture node path (source `mic`, so it is diarized). Also connected to `destination` when "Play sample out loud" is on (default on). Real-time pace by construction. When it ends the session auto-stops.

### 5.5 `stt-server`: the streaming loop

**Session (`session.py`)**: one per WebSocket.

1. Accept, start a 5 s timer for `start`. Verify token and `Origin` (5.6). Reject with `BUSY` if `MAX_SESSIONS` is reached.
2. Choose the engine: `ScriptedEngine` if `ENGINE=scripted`, else `WhisperEngine`. If `resume` and `(sessionId, source)` is in the resume registry, re-attach its diarizer state.
3. Send `ready`. Then loop: binary → `np.frombuffer(data, "<i2").astype(np.float32) / 32768` → `engine.push(samples)`; the engine returns zero or more results to send. `finish` → `engine.flush()` → send results → `finished` → close.
4. On disconnect (any reason): put the diarizer state in the resume registry for `RESUME_TTL_SEC`.

**WhisperEngine (`engines/whisper_engine.py`)**:

```
state: buffer (float32 audio since the current segment started, plus 200 ms pre-roll),
       total_samples, in_speech, seg_start_sample, last_interim_at, seg_index

push(samples):
  total_samples += len(samples); append to buffer
  feed VAD in 512-sample windows → events "start" / "end"
  on "start":  in_speech = True; seg_start_sample = event sample - 200 ms
  if in_speech and (now_samples - last_interim_at) >= INTERIM_EVERY_MS
               and the inference lock is free:              # skip interims under load
      text = transcriber.transcribe(segment_audio, beam=1, language)
      emit interim(segmentId, text, start, end=now)
  on "end", or segment length >= MAX_SEGMENT_SEC:
      text, stats = transcriber.transcribe(segment_audio, beam=WHISPER_BEAM_SIZE, language)
      if filters.is_hallucination(text, stats, duration): emit nothing (drop interim via
         an empty final so the client deletes the grey line)
      else speaker = diarizer.assign(segment_audio) if diarize and duration >= MIN_DIARIZE_SEC
                     else diarizer.last_speaker (or null)
           emit final(segmentId, text, start, end, speaker)
      seg_index += 1; trim buffer to the 200 ms pre-roll; in_speech stays True only for the
      MAX_SEGMENT_SEC cut
flush(): if in_speech, finalize the open segment as above
```

* All model calls run in `await asyncio.to_thread(...)` behind one process-wide `asyncio.Lock` (one model instance; finals wait for the lock, interims skip when it is held). Log per call: audio seconds, decode ms, real-time factor.
* Empty interim text is not sent.
* Times sent to the client: `startSec = seg_start_sample / 16000`, `endSec = current or end sample / 16000`.

**Transcriber (`transcriber.py`)**:

```python
from faster_whisper import WhisperModel
model = WhisperModel(cfg.whisper_model, device=cfg.device, compute_type=cfg.compute_type,
                     download_root=cfg.model_cache_dir)
segments, info = model.transcribe(
    audio,                         # float32 mono 16 kHz numpy array
    language=language,             # None = auto-detect
    beam_size=beam,
    vad_filter=False,              # we already segmented
    condition_on_previous_text=False,
    without_timestamps=True,
    temperature=0.0,
)
segs = list(segments)              # generator: must be consumed
text = " ".join(s.text.strip() for s in segs).strip()
stats = {avg_logprob: min(...), no_speech_prob: max(...), compression_ratio: max(...)}
```

Imports of `faster_whisper`, `torch`, `silero_vad`, `speechbrain` are **lazy** (inside the backend classes) so tests and scripted mode run with only `requirements.txt`. `FakeTranscriber` returns a deterministic string derived from the audio length (for tests).

**Hallucination filter (`filters.py`)**: drop a final when any of: `no_speech_prob > 0.6 and avg_logprob < -1.0`; `compression_ratio > 2.4`; or the normalized text is in a blocklist (`"thank you."`, `"thanks for watching!"`, `"you"`, `"bye."`, `"subtitles by"`…) and the segment is shorter than 2 s. Unit-tested.

**VAD (`vad.py`)**: `SileroVad` wraps `silero_vad.load_silero_vad()` + `VADIterator(model, sampling_rate=16000, min_silence_duration_ms=ENDPOINT_SILENCE_MS, speech_pad_ms=100)`, fed 512-sample tensors **[verify API of the installed version]**. `EnergyVad` (RMS threshold with hangover) has the same interface; used in tests and as the fallback if Silero fails to load.

**ScriptedEngine (`engines/scripted.py`)**: reads `SCRIPT_PATH` (the same `transcript.json` the browser mock uses). Uses only `total_samples` as the clock: emits growing interims word by word and a final at each line's end, `speaker` from the script. Lets the real browser client, auth, protocol and timing be tested end to end without a model.

### 5.6 Token (Next `lib/stt/token.ts` + `stt-server/app/auth.py`)

```
payload  = {"sid": sessionId, "src": source, "exp": nowSec + 60}
token    = b64url(JSON(payload)) + "." + b64url(HMAC_SHA256(secret, b64url(JSON(payload))))
```

Node: `crypto.createHmac("sha256", secret)`. Python: `hmac.new(secret, msg, hashlib.sha256)` and `hmac.compare_digest`. Server checks signature, `exp >= now - 5` (clock skew), and that `sid` / `src` match the `start` message. `Origin` must be in `ALLOWED_ORIGINS`. Token is in the first message, not the URL, so it does not land in proxy logs. Tests on both sides use the same fixed vector (secret, payload, expected token) so the two implementations cannot drift.

### 5.7 Browser `WhisperProvider` (`lib/stt/whisper.ts`)

`new WebSocket(wsUrl)`, `binaryType = "arraybuffer"`; on open send `start`; wait for `ready` (5 s timeout → `STT_UNAVAILABLE`); `sendAudio` sends `chunk.pcm16.buffer` (buffer chunks until `ready`); `ping` every 10 s when idle; `finish()` sends `finish` and waits for `finished` (max 3 s). Error code mapping: `AUTH_FAILED` → `STT_TOKEN_FAILED`, `BUSY` → `STT_BUSY`, others → `STT_CONNECTION_LOST`. `whisper-protocol.ts` is the pure parser/serializer (unit-tested): server JSON → `SttResult` (adds `source`), ignores unknown types.

`MockSttProvider` (`lib/stt/mock.ts`): in-browser equivalent of `ScriptedEngine`, clocked by audio samples received; `?mockFast=1` multiplies time by 10 (tests only).

`ResilientProvider` (`lib/stt/resilient.ts`): ring buffer of the last 10 s of chunks. On unexpected close: status `reconnecting`, fetch a new token, reconnect with `resume: true` and backoff 0.5, 1, 2, 4, 8 s (5 tries), resend chunks after the last final's `endSec`, add `offsetSec` (audio seconds acknowledged before the drop) to every result, and map new `segmentId`s into the same engine. After 5 failures → `STT_GAVE_UP` (transcript kept; Stop still makes notes).

### 5.8 Diarization (`stt-server/app/diarizer.py`)

* `EcapaEmbedder`: `from speechbrain.inference.speaker import EncoderClassifier`; `EncoderClassifier.from_hparams(source="speechbrain/spkrec-ecapa-voxceleb", savedir=MODEL_CACHE_DIR/ecapa)`; `encode_batch(torch.from_numpy(audio)[None])` → 192-d, L2-normalized **[verify import path for the installed version]**.
* `OnlineDiarizer.assign(audio) -> int`: embed; cosine similarity to each centroid; best ≥ `SPK_THRESHOLD` → that speaker, centroid = normalized running mean; else if speakers < `MAX_SPEAKERS` → new speaker id; else nearest. Segments shorter than `MIN_DIARIZE_SEC` reuse the last speaker.
* State is per `(sessionId, source)` and survives reconnects through the resume registry.
* Tests use `FakeEmbedder` with fixed vectors: two clear clusters → ids 0/1 assigned stably; a third distinct voice → 2; cap at `MAX_SPEAKERS`; short segment → previous speaker.
* Tuning in M10: record 2 minutes of the two demo speakers, run `smoke_stream.py --diarize`, adjust `SPK_THRESHOLD` until most lines are right. Rename-speaker UI covers the rest. Tip for the demo: each speaker says one full sentence at the start so clusters form early.
* Fallback if ECAPA is too slow or wrong: `pyannote` embedding model (needs a Hugging Face token) or `DIARIZE_BACKEND=off` + two mics recorded as two sources (labels by source).

### 5.9 Transcript engine (`src/lib/transcript/engine.ts`)

State: `lines` ordered by `startMs`; `bySegment: Map<source + segmentId, lineId>`; `speakers: SpeakerMap`; `recordingStartPerf`; `streamStartPerf` per source.

* **Interim**: create or update the line for `segmentId` in place (`isFinal: false`).
* **Final**: update that same line, mark final; empty final text deletes the line.
* **Speaker key**: two sources → `speakerKey = source`. One source → `spk:<speaker>` when `speaker !== null`, else the previous line's key for that source, else `source`.
* **Display names** (`speakers.ts`): `mic → "You"`, `tab → "Remote"`, `spk:N → "Speaker <first-seen order>"`. `rename(key, name)` recomputes `speaker` on all lines (past and future).
* **Times**: `startMs = (streamStartPerf - recordingStartPerf) + startSec * 1000`.
* **Lag** (`lag.ts`): on each final, `lagMs = performance.now() - (streamStartPerf + endSec * 1000)`; also for the **first interim** of each segment (that is the number the audience sees). `stats()` → `{ count, medianMs, p95Ms }`, logged every 10 finals, shown in `LagBadge` with `?debug=1`.
* Emits `change` at most once per animation frame.

Tests: interim, interim, final → one final line, same id; empty final deletes; two sources keep separate segments; speaker null inherits; rename updates all lines; lag stats on known numbers.

### 5.10 Browser persistence (`persist.ts`, `idb`)

DB `venxa-notes` v1: `sessions` (`{ id, startedAt, sources, status: "recording" | "stopped" | "submitted", meetingId?, speakers, highlights }`) and `lines` (key `[sessionId, id]`, index `bySession`). Write each final line, rename and highlight immediately. On `/record` load, an unfinished session shows `ResumeDialog`: **Generate notes from saved transcript** / **Discard**. Tests use `fake-indexeddb`.

### 5.11 RecordingSession (`lib/session/recorder.ts`)

```
start({ sources: ("mic"|"tab")[] | "replay", language })
  1. support check → UNSUPPORTED_BROWSER
  2. sessionId = nanoid(); start capture for each source (tab first, so its picker shows before the mic prompt)
  3. per source: POST /api/stt-token, create provider via factory, wrap in ResilientProvider,
     connect({ sessionId, source, language, diarize: sources.length === 1, resume: false })
  4. pipe chunks → provider, results → engine; persist session row; state = "recording"
stop()
  1. t0 = performance.now(); state = "finishing"
  2. stop capture; await provider.finish() for each source in parallel (max 3 s)
  3. engine.finalizeOpenLines()  (any interim left becomes final)
  4. POST /api/meetings → { id, url }; state = "summarizing"
  5. POST /api/meetings/{id}/summarize
  6. state = "done", stopToNotesMs = performance.now() - t0; session row → submitted
highlight(label?), rename(key, name)
```

Errors before recording starts abort `start` and clean up; errors during recording show a banner and keep the transcript; `SAVE_FAILED` keeps the IndexedDB copy and offers "Try again".

### 5.12 Notes generation (`src/lib/notes/`)

`schema.ts`:

```ts
export const LlmNotesSchema = z.object({
  summary: z.string(),
  decisions: z.array(z.object({ text: z.string(), line: z.number().int() })),
  actionItems: z.array(z.object({
    task: z.string(), owner: z.string().nullable(), due: z.string().nullable(), line: z.number().int(),
  })),
});
```

`prompt.ts` renders numbered lines, `L12 [04:31] Speaker 2: text`. The system prompt asks for a 3 to 6 sentence summary; only decisions actually agreed; action items with an owner only if named or clearly volunteered and a due date only if said (spoken wording, "by Friday"); the line number where each was said; nothing invented. It also notes that the transcript is automatic speech recognition and may contain small errors.

`anthropic-llm.ts`:

```ts
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

const client = new Anthropic(); // reads ANTHROPIC_API_KEY
const res = await client.messages.parse({
  model: env.LLM_MODEL,                       // "claude-opus-5-5"
  max_tokens: 16000,
  system: SYSTEM_PROMPT,
  messages: [{ role: "user", content: renderTranscript(lines) }],
  output_config: { effort: env.LLM_EFFORT, format: zodOutputFormat(LlmNotesSchema) },
});
if (res.stop_reason === "refusal" || !res.parsed_output) throw new NotesAttemptError(…);
```

On this model: no `temperature`, no assistant prefill, no `thinking` budget (`effort` is the dial). Catch SDK errors with its typed classes. Optional, only if the installed SDK accepts it on the beta parse path: server-side refusal fallback (beta `server-side-fallback-2026-07-01`, `fallbacks: "default"`); otherwise a refusal is handled by retry then transcript-only.

`mock-llm.ts`: deterministic. Decisions = lines matching `/\b(decided|agreed|let's go with|we'll go with)\b/i`; action items = `/\b(I'll|I will|can you|action item|todo|will send|will update)\b/i`, owner = that line's speaker, due = a matched `by (Monday|…|Friday|tomorrow|end of (day|week))` or null.

`summarize.ts`: attempt 1 → validate (zod + every `line` in `1..transcript.length`) → on any failure attempt 2 → success maps `line` to `{ lineId, timestampMs }`, `status: "ready"`; both fail → `status: "transcript_only"`, `notesError: "We couldn't generate notes for this meeting. The full transcript is below."`. Store `timings.summarizeMs`. Empty transcript skips the LLM ("No speech was captured.").

### 5.13 Storage

`MeetingStore { create, get, update }`. `file-store.ts`: JSON in `DATA_DIR/meetings/`, atomic write (tmp + rename), id checked against `/^[A-Za-z0-9_-]{21}$/` first. `pg-store.ts` (`postgres`): `create table if not exists meetings (id text primary key, created_at timestamptz not null default now(), record jsonb not null)`; update = read-modify-write in a transaction. `ids.ts`: `nanoid()` and `nanoid(10)`.

### 5.14 Notes page (`app/n/[id]/page.tsx`)

Server component: title, date, duration; **Summary**; **Decisions** with `[mm:ss]` links to `#line-<lineId>`; **Action items** table (task, owner, due, link); **Highlights**; **Full transcript** with `id="line-<id>"`, speaker color, timestamp; `:target` highlight. `pending` → "Generating notes…" with `<meta http-equiv="refresh" content="2">`. `transcript_only` → message above the transcript. No forms; an optional tiny "Copy link" client component. `robots: { index: false }`. Works with JavaScript disabled.

### 5.15 UI

* `/`: big **Record**, choice **Mic** / **Mic + Tab** / **Tab only**, **Replay sample**, language select (S4, hidden until M11), non-Chromium notice (`browser-support.ts`: `AudioWorkletNode`, `getDisplayMedia`, `navigator.userAgentData?.brands` contains "Chromium"). Navigates to `/record?sources=…`; `/record` shows a "Start" button if capture needs a fresh user gesture.
* `/record`: red dot + elapsed time, connection pill (connecting / live / reconnecting / STT unavailable), **Highlight**, **Stop**. `TranscriptView`: finals normal, interim grey italic in the same row (same key), speaker chip color per `speakerKey`, `[mm:ss]`, auto-scroll only at the bottom ("Jump to live" otherwise), click a chip to rename. After Stop: "Saving transcript…" → "Generating notes…" → `NotesLinkCard` (link, Copy, Open, "Notes ready in 6.2 s"). Errors in `ErrorBanner` from `USER_MESSAGES`.
* Tailwind, high contrast, 18 px base on `/record`, notes page readable at 375 px.

---

## 6. Build order (do these in sequence)

Each milestone ends with its **verify** step passing and a `progress.md` update. Size: S < 1 h, M a few hours, L most of a day.

### M0. Scaffold both projects (M)

1. Next app: in `venxa_ai_notetracker/`, move `src/README.md` aside, run
   `npx create-next-app@16 src --ts --app --eslint --tailwind --no-src-dir --import-alias "@/*" --use-npm --yes`
   (if a flag is rejected, run without it and choose the same options), restore the README line ("Frontend Repo.") at the top of the new `src/README.md`. The scaffold also runs `git init` inside `src/`: that nested repo must not stay (the repo root is `venxa_ai_notetracker/`), and it adds Next's own `src/AGENTS.md` (keep it; it says to read `node_modules/next/dist/docs/` before using Next APIs). It also pins `@types/node@^20`; run `npm i -D @types/node@^22` before installing vitest (peer conflict otherwise).
2. `src/`: `npm i @anthropic-ai/sdk zod nanoid idb postgres server-only`; `npm i -D vitest @vitest/coverage-v8 fake-indexeddb @playwright/test tsx`; `npx playwright install chromium`.
3. `src/package.json` scripts: `typecheck`, `test`, `test:watch`, `e2e`, `sample`, `smoke:llm`, `backup-notes`, `stt:fake` (`node scripts/run-stt-fake.mjs`).
4. `vitest.config.ts`, `playwright.config.ts` (7.2), `.env.example` → `.env.local`, `.gitignore` (`.data*/`, `.env*.local`, `test-results/`, `playwright-report/`).
5. `stt-server/`: `python -m venv .venv` (Python 3.12; 3.13 works for the core deps), `pip install -r requirements.txt pytest httpx2` (`httpx2`, not `httpx`: Starlette's TestClient now wants it; `fastapi>=0.165`, `uvicorn[standard]>=0.55`, `numpy>=2.5`, `pydantic>=2`); `requirements-ml.txt` lists `faster-whisper>=1.2.1`, `silero-vad>=6.3`, `speechbrain>=1.1.2`, `torch`, `torchaudio` but is **not** installed yet. `.gitignore`: `.venv/`, `models/`, `.env`.
6. Skeletons: `app/main.py` with `GET /health`; Next `app/api/health/route.ts`; folder trees from section 2.
7. ~~`git init`~~ **Skipped by the user's decision (2026-12-04): no git work, no new git files.**

Verify: `src/`: `npm run lint && npm run typecheck && npm test -- --passWithNoTests && npm run build`; `/api/health` → `{ ok: true, stt: "mock", llm: "mock", storage: "file" }`. `stt-server/`: `pytest` (one health test via `TestClient`) passes.

### M1. Contracts, errors, fixtures (S)

`types/shared.ts`, `lib/errors.ts`, `lib/env.ts`, `fixtures/transcript.json` (about 40 lines, 2 speakers, about 5 minutes, ≥2 decisions, ≥3 action items with owners and one due date; per line `startSec`, `endSec`, `speaker`, `text`), `fixtures/notes.json`, `fixtures/transcriptStream.ts`; `scripts/make-sample-wav.mjs` (run once); `stt-server/app/protocol.py` + `config.py`.

Verify: fixture validation test against zod mirrors of the types; a pytest that loads `../src/fixtures/transcript.json` into the scripted-engine model; typecheck.

### M2. Browser audio (M)

`resample.ts`, `pcm16.ts` (+ tests), `constraints.ts`, `capture-processor.js`, `capture.ts`, `replay.ts`, `browser-support.ts`.

Verify: unit tests; a dev-only page `app/dev/audio/page.tsx` (guarded by `NODE_ENV !== "production"`) logs rate, samples and ms per frame for mic and replay in Chrome.

### M3. Whisper STT server (L)

`auth.py` (+ shared test vector), `session.py`, `engines/base.py`, `engines/scripted.py`, `engines/whisper_engine.py`, `vad.py`, `transcriber.py`, `filters.py`, `diarizer.py`, `prefetch.py`, `scripts/smoke_stream.py`, `Dockerfile`, `Dockerfile.gpu`, `Caddyfile.example`, `stt-server/README.md`.

Tests (core deps only, no model download):
* `test_auth.py`: valid token, expired, bad signature, sid/src mismatch, foreign Origin.
* `test_whisper_engine.py` with `EnergyVad` + `FakeTranscriber` + `FakeEmbedder` on synthetic audio (sine bursts and silence): interims every 600 ms during speech, final after 500 ms silence with the same `segmentId`, 12 s cut, `flush()` finalizes, interims skipped while the lock is held, hallucinated final becomes an empty final.
* `test_diarizer.py`, `test_filters.py`, `test_scripted.py`.
* `test_ws.py` with `TestClient.websocket_connect`: no `start` in 5 s → 4401; bad token → `AUTH_FAILED`; scripted session → `ready`, interims, finals, `finish` → `finished`; `MAX_SESSIONS + 1` → `BUSY`; resume re-attaches the diarizer.

Verify: `pytest` green; `uvicorn app.main:app --port 8765` with `ENGINE=scripted` starts and `/health` reports it. Docker images are built in M10.

### M4. Browser STT client (M)

`lib/stt/token.ts` (+ the same test vector as Python), `app/api/stt-token/route.ts` (mock → `{ provider: "mock" }`; whisper → signed token + `wsUrl`; rate limit; Origin check), `provider.ts`, `mock.ts`, `whisper-protocol.ts` (+ tests), `whisper.ts`, `resilient.ts` (+ tests with a fake dropping provider), `token-client.ts`.

Verify: unit tests; `curl -X POST localhost:3000/api/stt-token -d '{"sessionId":"x","source":"mic"}'` returns `{"provider":"mock"}`; after `npm run build`, neither `STT_TOKEN_SECRET`'s name nor its value appears in `.next/static`.

### M5. Transcript engine and persistence (M)

`engine.ts`, `speakers.ts`, `lag.ts`, `persist.ts` with every test from 5.9 and 5.10.

Verify: `npm test`.

### M6. Notes backend (M)

`storage/*`, `notes/*`, `app/api/meetings/route.ts`, `app/api/meetings/[id]/summarize/route.ts`.

Tests: store round trip and bad id; routes called directly with `new Request(…)` (201 / 400 / 413 / 404, summarize with mock LLM → `ready` with valid `lineId`s); `summarize.ts` with a fake LLM failing once (still `ready`), twice (`transcript_only`), bad line numbers (failure), empty transcript (no LLM call).

Verify: `npm test`; `curl` both routes with the fixture.

### M7. Recording UI and orchestration (L)

`lib/session/recorder.ts`, `hooks/useRecordingSession.ts`, components, `app/page.tsx`, `app/record/page.tsx`: Highlight (S1), rename, replay, resume dialog, error banners, status pill, Stop-to-notes timer, `?debug=1` lag badge.

Verify (manual, Chrome): with `STT_PROVIDER=mock`: Record → grey then final lines, two speakers → rename → Highlight → Stop → link card with time → link opens; Replay → same; refresh mid-way → resume → notes. Then with `STT_PROVIDER=whisper` and `npm run stt:fake` running: the same flow works through the real WebSocket client.

### M8. Notes page (M)

`app/n/[id]/page.tsx`, `not-found.tsx`, styles, jump links, pending refresh, transcript-only state, `scripts/make-backup-notes.mjs`.

Verify: private window with JavaScript disabled: readable, links jump; `curl` of the page contains no `<form`, `<input`, `<textarea`, `contenteditable`.

### M9. End-to-end tests and hardening (M)

Playwright specs (7.2), `smoke-llm.mjs`, `src/README.md` (run, env, mock vs whisper), dev pages guarded, both READMEs list the commands.

Verify: `src/`: `npm run lint && npm run typecheck && npm test && npm run e2e && npm run build`; `stt-server/`: `pytest`. **This is the "built in one go" line.**

### M10. Real Whisper, hosting, demo kit (needs GPU, keys, hardware)

1. Dev machine, CPU: `pip install -r requirements-ml.txt`, `WHISPER_MODEL=small.en WHISPER_DEVICE=cpu`, `python -m app.prefetch`, run the server, `python scripts/smoke_stream.py ../src/public/sample/meeting.wav` → prints interim/final lines, real-time factor, per-segment latency.
2. Browser against the CPU server with `STT_PROVIDER=whisper`: words appear; note the lag (may exceed 2 s on CPU; that is expected).
3. GPU host from the credits: build `Dockerfile.gpu` (weights prefetched at build), run with `--gpus all`, put Caddy in front for `wss://`, set `ALLOWED_ORIGINS` to the deployed app. `/health` reports `cuda` and `large-v3-turbo`.
4. Lag on GPU: two people, mic only, 2 minutes: `LagBadge` median of first-interim lag < 2 s. If not: lower `INTERIM_EVERY_MS` to 400, `ENDPOINT_SILENCE_MS` to 400, move the GPU nearer, or use `distil-large-v3` / `small.en`.
5. Diarization tuning (5.8): adjust `SPK_THRESHOLD` with the two demo voices; record what worked under Decisions.
6. Mic + Tab with headphones: "You" / "Remote". Untick "Share tab audio": clear error, recording does not start. Same in Edge.
7. Deploy the Next app with `STT_PROVIDER=whisper`, `WHISPER_WS_URL=wss://…/ws`, `STT_TOKEN_SECRET`, `LLM_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`, `STORAGE=postgres`, `DATABASE_URL`, `PUBLIC_BASE_URL`. `npm run smoke:llm`. `/api/health` OK.
8. Stop-to-notes for the 5-minute fixture with the real LLM < 10 s (`backup-notes` prints it). If not: keep `LLM_EFFORT=low`, trim the prompt, then raise model choice with the team.
9. Provided sample audio in place; Replay with real Whisper end to end.
10. `npm run backup-notes` against the deployed app; save the link in `progress.md`.
11. Stage-laptop backup: CPU `stt-server` running locally with `small.en` and the Next app pointed at it by env, tested once.
12. Rehearsal script, two timed rehearsals on the stage laptop and browser profile, a screen recording of one good run.

### M11. Optional stretch (only after M10 step 12 passes)

* **S2 webhook** (S to M): after `ready`, if `ACTION_ITEMS_WEBHOOK_URL` is set, POST one JSON per action item (`{ meetingId, url, task, owner, due, timestampMs }`), 3 s timeout each, failures logged, never blocking.
* **S3 ask** (M): `POST /api/meetings/[id]/ask`, whole transcript in the prompt (no RAG), plain-text answer citing `[mm:ss]`, small chat box on the notes page, 10/min per IP. Mock LLM returns the best-matching line.
* **S4 languages** (S): needs a multilingual model (`large-v3-turbo`, not `*.en`). Language select on `/` (including "Auto-detect" → `language: null`), passed through `connect()` to the `start` message.

---

## 7. Testing

### 7.1 Unit

| Where | Module | Must cover |
|---|---|---|
| src | resample, pcm16 | lengths at 48k/44.1k/16k, peak, clamp, sign |
| src | token | shared test vector, expiry |
| src | whisper-protocol | ready, interim, final, error, unknown types ignored |
| src | resilient | drop → reconnect with `resume` → buffered audio resent → offset applied; 5 failures → `STT_GAVE_UP` |
| src | engine, speakers, lag | section 5.9 list |
| src | persist | write, rename, restore, discard |
| src | summarize, storage, routes | sections 5.12, 5.13, M6 list |
| src | fixtures | match zod mirrors of the types |
| stt-server | auth, engine, diarizer, filters, scripted, ws | M3 list |

### 7.2 End to end (Playwright, Chromium)

`playwright.config.ts`: two `webServer` entries:

1. Next: `npm run build && npm run start`, env `STT_PROVIDER=mock`, `LLM_PROVIDER=mock`, `STORAGE=file`, `DATA_DIR=.data-e2e` (port 3000).
2. For `whisper-protocol.spec.ts` only, a second Next instance on port 3001 with `STT_PROVIDER=whisper`, `WHISPER_WS_URL=ws://localhost:8766/ws`, a test `STT_TOKEN_SECRET`, plus `node scripts/run-stt-fake.mjs` (starts `stt-server` from its `.venv` on 8766 with `ENGINE=scripted`, the same secret, `ALLOWED_ORIGINS=http://localhost:3001`). The runner script picks `.venv/Scripts/python.exe` on Windows and `.venv/bin/python` elsewhere.

Launch args: `--use-fake-ui-for-media-stream`, `--use-fake-device-for-media-stream`, `--autoplay-policy=no-user-gesture-required`; `permissions: ["microphone"]`.

* `demo-path.spec.ts`: `/` → Record (Mic) → `?mockFast=1` → grey line then final lines from two speakers → rename Speaker 1 → every row updates → Highlight → Stop → link card with a time → open the link in a **new browser context** → summary, ≥1 decision, ≥1 action item, jump links resolve → no `form`, `input`, `textarea`.
* `whisper-protocol.spec.ts`: same path against the scripted `stt-server`: lines arrive through the real WebSocket client, labels from server `speaker` ids, Stop → `finished` → notes link.
* `replay.spec.ts`: Replay sample → lines → Stop → notes link.
* `notes-page.spec.ts`: unknown id → 404; a `transcript_only` record shows the message and the transcript.
* `resume.spec.ts`: 3 final lines, reload → resume dialog → "Generate notes" → link.

Tab capture is not automated; it is in the manual checklist.

### 7.3 Acceptance criteria map (`story.md`)

| AC | Covered by | How |
|---|---|---|
| 1 First words < 2 s | M7, M10.4 | lag badge (first-interim lag) on GPU |
| 2 Tab audio / unticked error | M2, M10.6 | zero-track branch test + manual |
| 3 Mic + tab labels | M5 tests, M10.6 | engine test + manual |
| 4 One-mic speakers + rename | M3 diarizer tests, e2e, M10.5 | fake embeddings in tests, real voices in M10 |
| 5 Speaker + timestamp every line | e2e | assert every row |
| 6 Grey interim replaced in place | engine test, e2e | same id from interim to final |
| 7 Notes, retry, transcript-only | M6 tests, e2e | |
| 8 Stop-to-notes < 10 s | M10.8 | timer on screen + `backup-notes` |
| 9 Unguessable, read-only, no login | M6, M8, e2e | id regex, new context, no form elements |
| 10 Refresh/crash keeps transcript | M5, `resume.spec.ts` | |
| 11 Replay through the same pipeline | `replay.spec.ts`, M10.9 | |
| 12 Chrome + Edge on the stage laptop | M10.6, M10.12 | manual |
| 13 No long-lived secrets in the browser | M4 verify | build grep; browser holds only 60 s tokens |

---

## 8. Risks and fallbacks

| Risk | Fallback |
|---|---|
| No GPU in the credits / GPU host unreachable from the venue | CPU server with `small.en` int8 (more lag), on a cloud VM or the stage laptop; Replay mode; backup notes link |
| Lag > 2 s | Check `smoke_stream.py` timings: decode time → smaller model / `distil-large-v3`; cadence → `INTERIM_EVERY_MS=400`; network → host nearer; render → lag log per stage |
| Whisper hallucinates on silence or noise | VAD gating, `condition_on_previous_text=False`, filter in 5.5, headphones, noise suppression on the mic |
| Diarization wrong in the first seconds | Intro sentence per speaker, `SPK_THRESHOLD` tuning, rename UI; last resort two mics recorded as two sources |
| ECAPA / Silero API differs in the installed version | Both are behind small wrapper classes; `EnergyVad` fallback; pyannote embedding as alternative embedder |
| CUDA / cuDNN mismatch for CTranslate2 | Use the versions pinned in `Dockerfile.gpu`; test the image in M10.3 before the event day |
| Venue blocks `wss://` on a custom port | Serve `stt-server` behind Caddy on 443 |
| Token secret leaks | Rotate `STT_TOKEN_SECRET` on both servers; tokens expire in 60 s anyway |
| LLM slow or invalid output | `LLM_EFFORT=low`, retry once, transcript-only page |
| Serverless file storage lost | `STORAGE=postgres` on every deployed environment |

---

## 9. Out of scope (unchanged from the story)

Mobile, Firefox, Safari; accounts and login; editing notes after sharing; video; long-term audio storage.
