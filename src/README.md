Frontend Repo.

# Venxa AI Note Tracker (web app)

Next.js 16 app: open a link, press **Record**, press **Stop**, get a shareable read-only page with the summary, decisions
and action items. It records the microphone and/or a shared browser tab, shows a live transcript with speaker labels,
and keeps the transcript in the browser so a refresh or crash loses nothing. Desktop Chrome or Edge only.

Speech-to-text comes from the self-hosted Whisper service in [`../stt-server`](../stt-server). Notes come from Claude.

Plan: [`../docs/implementation-planv2.md`](../docs/implementation-planv2.md) | Progress: [`../docs/progress.md`](../docs/progress.md) | Agent rules: [`../AGENT.md`](../AGENT.md)

## Run (everything mocked: no keys, no GPU, no model)

```bash
npm install
cp .env.example .env.local     # defaults are all mock
npm run dev                    # http://localhost:3000
```

Open the page, choose **Try it with a sample recording** (or **Record** and speak). The mock recognizer replays a
scripted meeting; add `?mockFast=1` to the URL to run it 10x faster. `?debug=1` on `/record` shows the first-words lag.

## Environment (`.env.local`, server side only)

| Variable | Values | Notes |
|---|---|---|
| `STT_PROVIDER` | `mock` (default), `whisper` | `whisper` needs `WHISPER_WS_URL` and `STT_TOKEN_SECRET` |
| `WHISPER_WS_URL` | `ws://localhost:8765/ws` | `wss://…` when deployed |
| `STT_TOKEN_SECRET` | 32+ random characters | Must equal `stt-server/.env`. Never reaches the browser: the browser gets a 60 s signed token |
| `LLM_PROVIDER` | `mock` (default), `anthropic` | `anthropic` needs `ANTHROPIC_API_KEY` |
| `LLM_MODEL`, `LLM_EFFORT` | `claude-opus-5-5`, `low` | Low effort keeps Stop-to-notes under 10 s |
| `STORAGE` | `file` (default), `postgres` | `file` writes JSON under `DATA_DIR` (default `.data`); `postgres` needs `DATABASE_URL` |
| `PUBLIC_BASE_URL` | `http://localhost:3000` | Host used in the share link |

A bad combination fails at the first request with a message that names the variable, never its value.

## Mock vs Whisper

Mock is the default and what the tests use. To try the real client against the Whisper server without a model:

```bash
# terminal 1: the scripted stt-server on :8766 (reads STT_TOKEN_SECRET from .env.local)
npm run stt:fake
# terminal 2: .env.local -> STT_PROVIDER=whisper, WHISPER_WS_URL=ws://localhost:8766/ws, STT_TOKEN_SECRET=<32+ chars>
npm run dev
```

For real Whisper (CPU or GPU) follow [`../stt-server/README.md`](../stt-server/README.md).

## Commands

| | |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run lint` | ESLint |
| `npm run typecheck` | `next typegen` then `tsc --noEmit` |
| `npm test` | Vitest unit tests (no network, no browser) |
| `npm run e2e` | Playwright (Chromium): builds the app, starts it with mock providers on :3000, a second copy with `STT_PROVIDER=whisper` on :3001, and the scripted stt-server on :8766. Needs `npx playwright install chromium` once and `../stt-server/.venv` |
| `npm run sample` | Regenerates the placeholder `public/sample/meeting.wav` (replace it with the real sample for demos) |
| `npm run backup-notes` | Writes a finished fixture meeting and prints its link: the demo fallback when the live path fails |
| `npm run smoke:llm` | One real Claude call on the fixture transcript; prints validity and timing. Needs `ANTHROPIC_API_KEY`; costs one request |
| `npm run stt:fake` | Scripted stt-server (see above) |

Before handing work over: `npm run lint && npm run typecheck && npm test && npm run e2e && npm run build`, and `pytest`
in `../stt-server`.

## Layout

```
app/            pages (/ , /record, /n/[id]) and API routes (stt-token, meetings, health)
components/     UI pieces; components/notes/ for the notes page
hooks/          useRecordingSession (React binding for the recorder)
lib/session/    RecordingSession: capture -> STT -> transcript -> save -> notes
lib/audio/      mic and tab capture, resampling, sample replay
lib/stt/        mock and Whisper providers, reconnecting wrapper, token signing
lib/transcript/ live transcript engine and IndexedDB persistence
lib/notes/      LLM notes (Claude and mock), validation, notes page helpers
lib/storage/    file and Postgres meeting stores
fixtures/       demo meeting and expected notes (also read by stt-server scripted mode)
tests/unit      Vitest;  tests/e2e  Playwright
```

## Not automated

Tab audio capture (`getDisplayMedia`) and real microphones cannot be driven by Playwright. They are on the manual
checklist in `../docs/progress.md` (M10). `/dev/audio` is a development-only probe and returns 404 in production builds.

## Architecture

```mermaid
flowchart LR
    U[Desktop Chrome or Edge]

    subgraph Browser
        MIC[Microphone / Tab Audio]
        AUDIO[16 kHz PCM16 Capture]
        IDB[IndexedDB Transcript]
        UI[Live Transcript UI]
    end

    subgraph Next[Next.js 16 Server]
        API[API Routes]
        TOKEN[Signed STT Tokens]
        NOTES[Meeting and Summary APIs]
    end

    subgraph STT[Self-Hosted STT Server]
        WS[FastAPI WebSocket]
        VAD[VAD]
        WHISPER[Faster-Whisper]
        SPK[Speaker Diarization]
    end

    FILE[File JSON Storage]
    PG[PostgreSQL]
    CLAUDE[Anthropic Claude]

    U --> UI
    MIC --> AUDIO
    AUDIO -->|Mock STT| NOTES
    AUDIO -->|PCM16 + 60 s HMAC token| WS
    UI <--> IDB
    UI -->|Save meeting| NOTES
    API --> TOKEN --> WS
    WS --> VAD --> WHISPER --> SPK
    SPK -->|Interim / final transcript| UI
    NOTES --> FILE
    NOTES -.-> PG
    NOTES --> CLAUDE
    CLAUDE -->|Summary, decisions, actions| NOTES
    NOTES -->|Share link| U
```

## Security

- Store API keys, database credentials and `STT_TOKEN_SECRET` only in server environment variables or deployment secrets.
- Use HTTPS for the app and WSS for the STT WebSocket in production.
- Keep raw audio transient: the browser stores the transcript locally and the server does not store PCM audio.
- Use PostgreSQL instead of local JSON files for durable production deployments.
- Meeting URLs use unguessable 21-character IDs; links are currently bearer-style and have `noindex, nofollow` metadata.
- Set `DATA_RETENTION_DAYS` to control automatic deletion of old meeting records.
- Security response headers are enabled for browser-facing routes.

Production deployments should also add private-link authorization or passwords, TLS certificates, database encryption at rest, backup encryption, provider data-retention controls, centralized audit logs and regular dependency scanning.