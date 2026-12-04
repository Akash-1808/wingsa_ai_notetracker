# AGENT.md: Venxa AI Note Tracker

Instructions for any coding agent (or new teammate) working in this folder. Read this file first, every session.

## What this is

A browser app for the Escape Velocity hackathon: open a link, press **Record**, press **Stop**, get shareable meeting notes. It records from the mic and/or a shared browser tab, shows a live transcript with speaker labels (under 2 s lag), and on Stop produces a summary, decisions and action items on a read-only link. Desktop Chrome and Edge only.

Speech-to-text is **self-hosted Whisper**, served by our own streaming service in `stt-server/`.

## Read in this order

1. [`docs/progress.md`](docs/progress.md): where the build is, what is next, what is blocked.
2. [`docs/implementation-planv2.md`](docs/implementation-planv2.md): **the plan to build from**. Section 6 is the build order; section 5 has the details; section 4.2 is the WebSocket protocol.
3. [`docs/story.md`](docs/story.md): requirements and the 13 acceptance criteria.
4. [`docs/implementation-plan.md`](docs/implementation-plan.md): v1 (4-person split, provider not chosen). Background only; v2 wins where they differ.

## Layout

```
venxa_ai_notetracker/
├── AGENT.md
├── docs/               story, plans, progress
├── meetings/           not used by the app (do not store app data here)
├── src/                Next.js 16 app (package.json here)
│   ├── app/            routes: /, /record, /n/[id], /api/*
│   ├── components/  hooks/
│   ├── lib/            audio, stt, transcript, session, notes, storage, env, errors
│   ├── types/shared.ts contracts
│   ├── fixtures/       fake data matching the contracts (transcript.json is also used by stt-server)
│   ├── public/         worklets/capture-processor.js, sample/meeting.wav
│   ├── scripts/        sample WAV, run-stt-fake, smoke-llm, backup notes link
│   └── tests/          unit + e2e
└── stt-server/         Python 3.12, FastAPI WebSocket, faster-whisper, Silero VAD, ECAPA diarization
    ├── app/            main, config, auth, protocol, session, engines/, vad, transcriber, diarizer, filters
    ├── scripts/smoke_stream.py
    └── tests/
```

## Commands

Next app, from `src/`:

```bash
npm install
cp .env.example .env.local      # defaults are all mock
npm run dev                     # http://localhost:3000
npm run lint
npm run typecheck
npm test                        # vitest
npm run e2e                     # Playwright: mock STT + scripted stt-server, fake mic
npm run build
npm run stt:fake                # stt-server in scripted mode (no model needed)
npm run smoke:llm               # needs a real LLM_PROVIDER and its server API key
npm run backup-notes            # prints a finished notes link (demo backup)
```

STT server, from `stt-server/` (activate `.venv` first):

```bash
pip install -r requirements.txt pytest httpx2   # core: enough for tests and scripted mode
pytest
uvicorn app.main:app --port 8765                # ENGINE/WHISPER_* from .env
pip install -r requirements-ml.txt              # real Whisper, VAD, diarization (big download)
python -m app.prefetch                          # download model weights
python scripts/smoke_stream.py <audio file>     # stream a file to a running server, print results + timings
```

Before saying a milestone is done: `npm run lint && npm run typecheck && npm test && npm run e2e && npm run build` in `src/` **and** `pytest` in `stt-server/` must pass, or say exactly which one fails and why.

## Modes

Everything runs offline by default:

| Setting | Default | Real value |
|---|---|---|
| `STT_PROVIDER` (src) | `mock` (in-browser script) | `whisper` + `WHISPER_WS_URL` + `STT_TOKEN_SECRET` |
| `ENGINE` (stt-server) | `whisper` | `scripted` for tests and e2e |
| `WHISPER_BACKEND` / `VAD_BACKEND` / `DIARIZE_BACKEND` | `faster-whisper` / `silero` / `ecapa` | `fake` / `energy` / `fake` in unit tests |
| `WHISPER_MODEL` | `large-v3-turbo` on GPU | `small.en` or `base.en` with `WHISPER_DEVICE=cpu` for dev |
| `LLM_PROVIDER` | `mock` | `anthropic` + `ANTHROPIC_API_KEY`, `LLM_MODEL=claude-opus-5-5`, `LLM_EFFORT=low` |
| `LLM_PROVIDER=gemini` | opt-in | `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.1-flash-lite` (quota-limited free tier) |
| `STORAGE` | `file` (`.data/`) | `postgres` + `DATABASE_URL` (required when deployed) |

Tests never download models, call the network, or need a GPU or a key. ML libraries (`faster_whisper`, `torch`, `silero_vad`, `speechbrain`) are imported lazily inside their backend classes so the core test suite runs with `requirements.txt` only.

## Rules

### Workflow
- Follow the milestone order in plan section 6. No M11 stretch goals before M10 passes.
- After each milestone: run its verify step, tick the boxes in `docs/progress.md`, add a Log row, update "Current status".
- Any change to `types/shared.ts`, the WebSocket protocol (plan 4.2), or a tuning value goes in the **Decisions** table of `progress.md`. Change the protocol on both sides in the same change, with tests on both sides.
- Every module with logic ships with a unit test (vitest or pytest).
- Small, focused changes. No refactors outside the current milestone.
- **No git work.** Do not run `git init`, add git files (`.gitignore`, `.gitkeep`, hooks), commit, push, create remotes, or touch the scaffold's nested `src/.git`. Do not deploy unless the user asks.

### Secrets
- Secrets live only in server env files (`src/.env.local`, `stt-server/.env`, the hosts' settings). Never in code, fixtures, logs, docs or chat.
- `STT_TOKEN_SECRET` is shared by the Next server and `stt-server`, nobody else. The browser only gets 60 s HMAC tokens from `/api/stt-token`, sent in the first WebSocket message (never in the URL).
- `lib/env.ts`, `lib/stt/token.ts` and anything reading secrets import `server-only`. No `NEXT_PUBLIC_` variable holds a secret.
- Token signing in TypeScript and verification in Python are tested against the same fixed test vector.
- Health endpoints report names (provider, model, device), never secrets.

### Audio and streaming
- Live audio path: `AudioWorklet` → `resample.ts` → `pcm16.ts` → 16 kHz mono PCM16 little-endian. **Never** `MediaRecorder` for live transcription.
- Tab capture: `getDisplayMedia({ video: true, audio: … })`; zero audio tracks → `AppError("TAB_AUDIO_NOT_SHARED")`; stop the video track immediately.
- One WebSocket per audio source. Mic + tab → labels from the source ("You" / "Remote"), `diarize: false`. Single source → `diarize: true`, speaker ids from `stt-server`.
- Interim and final results share a `segmentId`; the transcript line keeps the same `id` (no jumping).
- `stt-server` runs model calls in a thread behind one lock; finals always run, interims are skipped under load. Keep `faster-whisper` called with `vad_filter=False`, `condition_on_previous_text=False`, and always consume its segment generator.
- Never send Whisper output for audio that VAD did not mark as speech; keep the hallucination filter on.
- All user-visible errors are `AppError` codes with messages in `USER_MESSAGES`. No raw exception text in the UI.

### Notes and the LLM
- Gemini uses the server-only official `@google/genai` SDK with JSON Schema output and Zod validation. `GEMINI_MODEL` is separate from the Anthropic model setting.
- Gemini can generate live highlights from bounded finalized transcript windows once a minute via `/api/highlights`; keep origin, size and rate-limit guards. Preserve manual highlights, persist live AI highlights and discard late results after Stop.
- Free-tier Gemini quotas and data-use terms apply; never promise unlimited free usage or silently switch to a paid model or fabricated notes.
- Call Claude only from server code, with the official `@anthropic-ai/sdk`: `client.messages.parse` + `zodOutputFormat(LlmNotesSchema)` in `output_config`, alongside `effort`.
- Model defaults to `claude-opus-5-5` (`LLM_MODEL`). Do not change the model on your own; it is the team's call.
- On this model: no `temperature`/`top_p`, no assistant prefill, no `thinking` budget (`effort` is the dial). Check `stop_reason === "refusal"` and a null `parsed_output` before using the result.
- The LLM returns line numbers; the server maps them to `lineId` + `timestampMs`. Out-of-range numbers are a failed attempt.
- Retry once, then `status: "transcript_only"` with a clear message. A bad LLM response never breaks the notes page.
- Catch SDK errors with its typed classes, not by matching message strings.

### Next.js 16
- Route handler and page `params` are Promises: `const { id } = await params`.
- `next.config.ts` has `cacheComponents: false` on purpose. API routes and `/n/[id]` export `dynamic = "force-dynamic"`; never export `runtime`. Do not turn Cache Components back on without updating the plan.
- Next 16 differs from older versions: read the relevant page in `src/node_modules/next/dist/docs/` before using a Next API (see `src/AGENTS.md`).
- Next.js route handlers cannot accept WebSocket upgrades; all WebSocket traffic goes to `stt-server`.
- `/n/[id]` stays a server component with no edit controls and must work with JavaScript disabled.

### Storage and links
- Meeting ids: `nanoid()` (21 chars). Validate `/^[A-Za-z0-9_-]{21}$/` before any file or DB access.
- File store writes atomically (tmp file + rename). `.data*/`, `stt-server/models/` and `stt-server/.venv/` are git-ignored.
- Deployed environments use `STORAGE=postgres`.

## Out of scope

Mobile, Firefox, Safari; accounts and login; editing shared notes; video; long-term audio storage. Do not build these.

## When unsure

Check the plan (section 5 for details, section 8 for fallbacks). If it does not answer the question, pick the simplest option that keeps the acceptance criteria true, record it under Decisions in `progress.md`, and mention it in your summary.
