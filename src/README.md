Frontend Repo.

# Venxa AI Note Tracker (web app)

Next.js 16 app: open a link, press **Record**, press **Stop**, get a shareable read-only page with the summary, decisions
and action items. It records the microphone and/or a shared browser tab, shows a live transcript with speaker labels,
and keeps the transcript in the browser so a refresh or crash loses nothing. Desktop Chrome or Edge only.

Speech-to-text comes from the self-hosted Whisper service in [`../stt-server`](../stt-server). Notes can come from Gemini,
Claude, or the offline mock provider.

Plan: [`../docs/implementation-planv2.md`](../docs/implementation-planv2.md) | Progress: [`../docs/progress.md`](../docs/progress.md) | Agent rules: [`../AGENT.md`](../AGENT.md)

## Run (everything mocked: no keys, no GPU, no model)

```bash
npm install
cp .env.example .env.local     # defaults are all mock
npm run dev                    # http://localhost:3000
```

Open the page, choose **Try it with a sample recording** (or **Record** and speak). The mock recognizer replays a
scripted meeting; add `?mockFast=1` to the URL to run it 10x faster. `?debug=1` on `/record` shows the first-words lag.
The landing page introduces the product and leads to the audio-source chooser. The recording workspace uses the same
capture and persistence pipeline; shared notes remain server-rendered and readable without JavaScript. Meeting-app
names on the landing page describe browser-tab usage, not official integrations.
UI icons use the locally bundled Phosphor icon font. Browser capabilities are checked after hydration so server and
client renders agree; recording remains disabled until that check completes.

## Environment (`.env.local`, server side only)

| Variable | Values | Notes |
|---|---|---|
| `STT_PROVIDER` | `mock` (default), `whisper` | `whisper` needs `WHISPER_WS_URL` and `STT_TOKEN_SECRET` |
| `WHISPER_WS_URL` | `ws://localhost:8765/ws` | `wss://…` when deployed |
| `STT_TOKEN_SECRET` | 32+ random characters | Must equal `stt-server/.env`. Never reaches the browser: the browser gets a 60 s signed token |
| `LLM_PROVIDER` | `mock` (default), `gemini`, `anthropic` | Gemini needs `GEMINI_API_KEY`; Anthropic needs `ANTHROPIC_API_KEY` |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | Gemini-only model; currently has a limited free tier |
| `LLM_MODEL`, `LLM_EFFORT` | `claude-opus-5-5`, `low` | Anthropic-only settings; do not affect Gemini |
| `STORAGE` | `file` (default), `postgres` | `file` writes JSON under `DATA_DIR` (default `.data`); `postgres` needs `DATABASE_URL` |
| `PUBLIC_BASE_URL` | `http://localhost:3000` | Host used in the share link |

A bad combination fails at the first request with a message that names the variable, never its value.

## Gemini notes and live highlights

Create a key in [Google AI Studio](https://aistudio.google.com/api-keys), then add these to `.env.local` (never a
`NEXT_PUBLIC_` variable), and restart `npm run dev`:

```dotenv
LLM_PROVIDER=gemini
GEMINI_API_KEY=your-key-here
GEMINI_MODEL=gemini-3.1-flash-lite
```

Gemini generates the summary, decisions, action items and timestamped highlights after Stop. While recording, the
app checks new finalized speech about once a minute (at least three final lines, up to the latest 100 lines per call).
Live highlights are marked AI, shown in the transcript, saved to IndexedDB and kept alongside manual highlights.
In-flight live results are discarded after Stop. Final notes use the complete saved transcript.

The live endpoint accepts at most 256 KiB and is limited to 2 requests/minute per IP and 6/minute per server process.
These are application safeguards, not a guarantee of Gemini quota availability. Live failures show an explicit status
and retry at the next interval. Final notes retry once, then retain a readable transcript-only page if generation fails.
There is no automatic paid-model or mock fallback. Mock and Anthropic modes do not make live Gemini calls.

The model's [free-tier pricing](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite#pricing) is quota-limited
and may change; verify your project's limits and billing settings in AI Studio. Free-tier inputs/outputs may be used
to improve Google's products: do not send confidential meeting content on that tier. Choosing Gemini sends transcript
text to Google from the server, not audio. Speech recognition still uses the separate STT provider.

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
| `npm run smoke:llm` | Calls the configured real Gemini or Anthropic provider with the fixture transcript; prints validity and timing. Needs its server API key; consumes provider quota |
| `npm run stt:fake` | Scripted stt-server (see above) |

Before handing work over: `npm run lint && npm run typecheck && npm test && npm run e2e && npm run build`, and `pytest`
in `../stt-server`.

## Layout

```
app/            pages (/ , /record, /n/[id]) and API routes (stt-token, meetings, highlights, health)
components/     UI pieces; components/notes/ for the notes page
hooks/          useRecordingSession (React binding for the recorder)
lib/session/    RecordingSession: capture -> STT -> transcript -> save -> notes
lib/audio/      mic and tab capture, resampling, sample replay
lib/stt/        mock and Whisper providers, reconnecting wrapper, token signing
lib/transcript/ live transcript engine and IndexedDB persistence
lib/notes/      LLM notes (Gemini, Claude, mock), live highlights, validation, notes page helpers
lib/storage/    file and Postgres meeting stores
fixtures/       demo meeting and expected notes (also read by stt-server scripted mode)
tests/unit      Vitest;  tests/e2e  Playwright
```

## Not automated

Tab audio capture (`getDisplayMedia`) and real microphones cannot be driven by Playwright. They are on the manual
checklist in `../docs/progress.md` (M10). `/dev/audio` is a development-only probe and returns 404 in production builds.
