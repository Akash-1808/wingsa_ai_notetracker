# Meeting Notes: Progress

**Plan:** [`implementation-planv2.md`](./implementation-planv2.md) (v2 wins over [v1](./implementation-plan.md)) | **Story:** [`story.md`](./story.md) | **Agent rules:** [`../AGENT.md`](../AGENT.md)

## Current status

| Field | Value |
|---|---|
| Current milestone | M9 done; M10 in progress: CPU Whisper part done, GPU, deploy, tuning and manual checks remain |
| Last updated | 2026-12-04 |
| STT | Self-hosted Whisper (`stt-server/`); mock in the browser until M4 |
| Mode | mock (STT_PROVIDER=mock, LLM_PROVIDER=mock, STORAGE=file; stt-server ENGINE=scripted for tests) |
| "Built in one go" line (M0–M9 green) | Not reached |
| Blocked on | Nothing for M0–M9. M10 needs a GPU host, a Gemini or Claude key and the stage laptop (see below) |

### How to resume

1. Read this file, then the milestone you are on in the plan (section 6).
2. First time only:
   - `cd src && npm install && cp .env.example .env.local`
   - `cd stt-server && python -m venv .venv`, activate it, `pip install -r requirements.txt pytest httpx2`, `cp .env.example .env`
   - put the same random `STT_TOKEN_SECRET` (32+ bytes, base64) in both env files
3. Re-run the verify step of the last ticked milestone before starting new work.
4. Tick boxes as you finish; add a **Log** row at the end of every milestone.

---

## Milestones

Plan section references in brackets.

### M0. Scaffold both projects [6 M0]
- [x] Next.js 16.5 app in `src/` (README line restored)
- [x] `src` deps: `@anthropic-ai/sdk zod nanoid idb postgres server-only`
- [x] `src` dev deps: `vitest @vitest/coverage-v8 fake-indexeddb @playwright/test tsx`, Playwright Chromium
- [x] `src` scripts: `typecheck test test:watch e2e sample smoke:llm backup-notes stt:fake` (the last four point at scripts that are written in later milestones)
- [x] `vitest.config.ts` (with a `server-only` test stub), `playwright.config.ts`, `.env.example`, `.env.local`, `.gitignore`
- [x] `stt-server/` venv (Python 3.13), `requirements.txt` installed, `requirements-ml.txt` written (not installed), `.env.example`, `.env`, `.gitignore`
- [x] Health endpoints: Next `/api/health`, stt-server `/health` (both checked with curl against a running server)
- [x] Folder trees from plan section 2 (only the folders needed so far; the rest appear with their milestones)
- [x] ~~git repo at `venxa_ai_notetracker/`~~ **skipped on purpose**: user said not to add any git files (see Decisions). Do not run `git init`, add `.gitignore`/`.gitkeep`-style git files, commit, or touch the scaffold's existing `src/.git`
- [x] **Verify:** `src` lint, typecheck, test (no tests yet), build all pass; `stt-server` pytest 1 passed, no warnings

### M1. Contracts, errors, fixtures [4, 6 M1]
- [x] `types/shared.ts` (plus the fixture shape `ScriptedMeeting`, see Decisions)
- [x] `lib/errors.ts` with all codes and `USER_MESSAGES`
- [x] `lib/env.ts` (zod, `server-only`, fail fast, never echoes values)
- [x] `fixtures/transcript.json` (46 lines, 2 speakers, 305 s, 4 decisions, 6 action items)
- [x] `fixtures/notes.json`, `fixtures/transcriptStream.ts` (script → final lines, script → timed interim/final stream)
- [x] `public/sample/meeting.wav` placeholder generated (60 s tones, not speech; header checked)
- [x] `stt-server/app/protocol.py`, `config.py`, `script.py`
- [x] **Verify:** vitest 21 passed (fixtures, env, errors); pytest 23 passed (protocol, config, fixture); lint and typecheck clean

### M2. Browser audio [5.1–5.4]
- [x] `resample.ts` + tests (48k, 44.1k, 16k passthrough, aliasing, upsample, edge cases)
- [x] `pcm16.ts` + tests (extremes, clamp, NaN, little-endian bytes)
- [x] `chunk.ts` (frame → `AudioChunk`, `capturedAtMs` = start of the audio) + tests
- [x] `constraints.ts`, `public/worklets/capture-processor.js` (batches ~200 ms, flush on request) + tests that run the real worklet file against a stub
- [x] `capture.ts`: mic, tab, zero-audio-track error, permission errors, track ended, device change, flush-on-stop, idempotent stop (21 tests with an injected fake browser)
- [x] `webaudio.ts` (the only Web Audio code), `replay.ts` (+ 6 tests), `browser-support.ts` (+ 9 tests)
- [x] Dev probe page `/dev/audio` (404 in production) and `scripts/probe-audio.mjs`
- [x] **Verify:** vitest 74 passed, lint + typecheck clean. Probe in headless Chromium with the sample WAV as fake mic: 13/13 checks passed (below). Production build: `/dev/audio` is 404, worklet and sample WAV are served
- [ ] Not done here: tab capture with real audio, Edge, a real microphone and speakers (manual, see M10 and the checklist)

Probe results (2026-12-04, headless Chromium, fake mic playing `meeting.wav`):

| Check | Prediction written first | Measured |
|---|---|---|
| Context rate | 16000 Hz (48000 if refused) | 16000 Hz |
| Worklet frame | ~200 ms = 3200 samples | 3200 samples = 200.0 ms |
| Chunk spacing | ~200 ms | 199.9 ms avg, 201 ms max |
| Replay pace | ~5 s of audio in 5 s | 4.6 s of audio in 5 s (the first ~0.4 s is decode + start) |
| After Stop | no more chunks, no errors | 16 → 16 chunks, 0 errors |

### M3. Whisper STT server [5.5, 5.6, 5.8]
- [x] `auth.py` (HMAC + Origin) + shared test vector (reproduces `src/fixtures/token-vector.json`)
- [x] `session.py` (start timeout, MAX_SESSIONS/BUSY, reader task + queue + backlog, finish, ping/pong, resume registry with TTL)
- [x] `engines/scripted.py` (+ `engines/base.py`, `engines/factory.py`)
- [x] `engines/whisper_engine.py` (VAD segmentation, interim cadence, final on silence / 12 s, lock + skip interims)
- [x] `vad.py` (Silero + Energy), `transcriber.py` (faster-whisper + Fake), lazy ML imports
- [x] `filters.py` (hallucination filter)
- [x] `diarizer.py` (ECAPA + Fake embedder, online clustering, export/restore state)
- [x] `prefetch.py`, `scripts/smoke_stream.py`
- [x] `Dockerfile`, `Dockerfile.gpu`, `Caddyfile.example`, `stt-server/README.md`
- [x] Tests: auth, engine, diarizer, filters, scripted, ws (83 total with M0/M1 tests)
- [x] **Verify:** `pytest` 83 passed. Scripted server started with uvicorn; `/health` reported `ready: true, engine: scripted`; `scripts/smoke_stream.py` over a real socket (8x speed, diarize on) got 9 finals / 89 results, both speakers, RTF 0.13
- [ ] Not done here (needs ML deps, a model, a GPU): Silero, SpeechBrain ECAPA, faster-whisper device lookup and `download_model` calls are marked `[verify]` in the code and are untested; both Dockerfiles are unbuilt; real lag, RTF and the diarization threshold are M10

### M4. Browser STT client [5.6, 5.7]
- [x] `lib/stt/token.ts` reproduces the shared vector (test); `issueSttToken` = 60 s expiry
- [x] `/api/stt-token` (mock + whisper, 30/min/IP rate limit, Origin check, `no-store`); logic in `lib/stt/token-route.ts`, rate limiter in `rate-limit.ts`
- [x] `provider.ts` (`createSttProvider`, `RoutedProvider`), `mock.ts`, `whisper-protocol.ts` (+ tests), `whisper.ts` (+ tests with a fake socket)
- [x] `resilient.ts` (+ tests: resume, buffered audio resent, offset applied and accumulated, backoff, give up, retract open interim)
- [x] `token-client.ts` (any failure is `STT_TOKEN_FAILED`)
- [x] **Verify:** vitest 151 passed (77 new), lint + typecheck clean, prod build OK. `curl -X POST /api/stt-token` returns `{"provider":"mock"}` (403 foreign Origin, 400 bad body, 405 GET). No `STT_TOKEN_SECRET` name or value anywhere in `.next/static`
- [x] **Cross-check over real sockets:** with `STT_PROVIDER=whisper`, a token from the Next route was accepted by the running scripted stt-server (`ready`), and the same token for a different `sessionId` was refused (`AUTH_FAILED`)
- [ ] Not done here: `WhisperProvider` against a real browser WebSocket (fake socket only), reconnect against a really dropped connection, `wss://`. Browser-level coverage comes with M7/M9 e2e

### M5. Transcript engine and persistence [5.9, 5.10]
- [x] `engine.ts` + tests (segment interim→final same id, empty final deletes, two sources keep separate segments, null speaker inherits, out-of-order lines sorted, change events coalesced per frame, `finalizeOpenLines`, `load`, whole scripted meeting replays to exactly the scripted lines)
- [x] `speakers.ts` + rename test (defaults You / Remote / Speaker N by first appearance, rename applies to past and future lines, empty name resets)
- [x] `lag.ts` (first-interim and final lag, median and p95) + stats test on known numbers; engine logs a summary every 10 finals
- [x] `persist.ts` (IndexedDB `venxa-notes` v1: `sessions`, `lines` with `bySession`) + fake-indexeddb tests; `attachPersistence(engine, persistence, sessionId)` writes each final, removal and speaker change in order
- [x] **Verify:** vitest 190 passed (39 new), lint + typecheck clean
- [ ] Not done here: `ResumeDialog` and the wiring into the recorder (M7); IndexedDB in a real browser (fake-indexeddb only)

### M6. Notes backend [5.12, 5.13]
- [x] `storage/*` (file store: atomic write, id check, per-id serialized updates; postgres store; `ids.ts`; `store.ts` picks one from env)
- [x] `notes/*` (schema, prompt, mock LLM, Anthropic LLM, `summarize.ts`, `factory.ts`)
- [x] `POST /api/meetings` (400 / 413 / 201)
- [x] `POST /api/meetings/[id]/summarize` (404, idempotent, concurrent calls share one run)
- [x] Tests: store, routes, summarize (retry, double failure, bad line numbers, empty transcript), Anthropic call shape (SDK mocked)
- [x] Server-side refusal fallback on the Anthropic call: **skipped** (see Decisions); a refusal is a failed attempt, retried once, then transcript-only
- [x] **Verify:** vitest 258 passed (68 new), lint + typecheck clean, build OK. Against the built app: `POST /api/meetings` with the fixture transcript returned 201 and a link; `summarize` returned `ready` (3 ms, mock) with 5 decisions and 10 action items whose `lineId`s are fixture line ids; repeat call returned `ready` again; unknown id 404, malformed id 404, empty body 400; no `ANTHROPIC_API_KEY` / `STT_TOKEN_SECRET` in `.next/static`
- [ ] Not done here (needs a key or a database): the real Claude call (`npm run smoke:llm`, M10) and `PgMeetingStore` against a real Postgres. Both are written to the plan but unexercised

### M7. Recording UI and orchestration [5.11, 5.15]
- [x] `lib/session/recorder.ts`, `hooks/useRecordingSession.ts`
- [x] Landing: Record, source choice, Replay sample, browser notice (`app/page.tsx`, `HomeChooser.tsx`)
- [x] Record page: status pill, timer, transcript view (grey interim in place, auto-scroll, Jump to live) (`app/record/`)
- [x] Rename speaker, Highlight (S1)
- [x] Stop → saving → generating → link card with Stop-to-notes time
- [x] Error banners for every `AppError` code (`ErrorBanner` reads `USER_MESSAGES`; retry on SAVE_FAILED / NOTES_FAILED)
- [x] Resume dialog, `?debug=1` lag badge
- [x] **Verify (mock STT, built app, Browser pane):** replay → grey then final lines, two speakers, rename, Highlight, Stop → link card; refresh mid-recording → resume dialog → notes; saved JSON has speakers, highlight, summary/decisions/action items
- [ ] Not done here: `STT_PROVIDER=whisper` with `npm run stt:fake` (`scripts/run-stt-fake.mjs` is M9); real mic and real tab capture (no audio hardware in the pane); the link target `/n/[id]` (M8)

### M8. Notes page [5.14]
- [x] `/n/[id]` sections (Summary, Decisions, Action items, Highlights, Full transcript), jump links, `:target` style
- [x] Pending refresh, transcript-only state, `not-found.tsx`, `noindex`
- [x] 375 px readable (no horizontal overflow); desktop type is 18 px
- [x] `scripts/make-backup-notes.mjs` (`npm run backup-notes` prints a link to a finished fixture meeting)
- [x] **Verify:** curl of the page has no `<form`, `<input`, `<textarea`, `contenteditable`; `noindex, nofollow` meta; unknown and malformed ids give 404; jump link lands on the highlighted line; pending, transcript-only and empty states checked; API-created meeting (POST, summarize, GET) renders with its highlight
- [ ] Not done here: a literal private window with JavaScript switched off (the page is server-rendered and the only client code is the Copy link button, but this was checked through curl and the Browser pane, not with JS disabled); projector check on real hardware

### M9. E2E and hardening [7]
- [x] `demo-path.spec.ts` (record, grey-to-final in place, two speakers, rename, highlight, stop, stranger opens notes in a new context, jump links resolve, no inputs)
- [x] `whisper-protocol.spec.ts` (scripted stt-server via `run-stt-fake.mjs`; real WebSocket client; token has no secret; foreign Origin gets 403)
- [x] `replay.spec.ts`, `notes-page.spec.ts` (404, transcript-only, pending), `resume.spec.ts`
- [x] `smoke-llm.mjs` (skip path and import path verified; the real call is M10)
- [x] `src/README.md`, `stt-server/README.md` complete
- [x] Dev-only pages guarded (`/dev/audio` is `notFound()` in production)
- [x] **Verify:** `src`: lint, typecheck, test (290), e2e (8), build all pass; `stt-server`: pytest 83 passed. **"Built in one go" line reached** for everything that needs no key, GPU or microphone
- [ ] Not done here: `npm run smoke:llm` against the real API (no key); tab capture and a real microphone (manual, M10)

### M10. Real Whisper, hosting, demo kit [6 M10] (needs GPU, keys, hardware)
- [x] CPU dev: ML deps installed (Python 3.13 works), weights prefetched (`small.en`, Silero, ECAPA; 549 MB in `stt-server/models`), `smoke_stream.py` on the 18.6 s test video: 3 finals, interim lag p50 2.25 s, RTF 1.20 (slightly slower than real time on this CPU), one speaker detected
- [x] Browser against the CPU server works end to end (`scripts/probe-whisper.mjs`: headless Chromium, fake mic playing the test video, real Whisper over the WebSocket): transcript, `?debug=1` first-words lag median 2.06-2.12 s / p95 2.2-2.3 s (CPU; the 2 s target is for the GPU), Stop to link 3.4 s with the mock LLM
- [x] Local GPU (RTX 3050 6 GB laptop, driver CUDA 12.2): CTranslate2 on CUDA with `nvidia-cublas-cu12` + `nvidia-cudnn-cu12`; `/health` shows `cuda` + `large-v3-turbo` (float16, fits in 6 GB; decode 0.9 s per 18.6 s of audio, `small.en` 0.4 s)
- [ ] GPU host: `Dockerfile.gpu` built, Caddy `wss://`, `/health` shows `cuda` + `large-v3-turbo` (still unbuilt; the local GPU run does not cover the Docker image)
- [ ] Lag on GPU: two people, 2 min, first-interim median < 2 s. Partial: the 18.6 s test video, one voice, replay in the UI on the local GPU: first-words median 1.07-1.28 s, p95 1.4 s, finals about 2.4 s behind, Stop to notes 1.5 s (mock LLM). Still to do with two live voices over 2 minutes
- [ ] Diarization tuned with the two demo voices (`SPK_THRESHOLD` = ____ )
- [ ] Mic + Tab with headphones: "You" / "Remote"; unticked tab audio → clear error; same in Edge
- [ ] Next app deployed (whisper, anthropic, postgres); `npm run smoke:llm`; `/api/health` OK
- [ ] Stop-to-notes < 10 s for the 5-minute fixture with the real LLM
- [x] Provided sample audio in place; replay with real Whisper (test video, 3 finals in the UI, notes link produced). In the in-app browser the first-words lag read median 7.1 s because the pane and Whisper share one CPU (headless Chromium: 2.1 s); a real-browser run on the stage laptop is still to do
- [ ] Backup notes link generated on the deployed app
- [ ] Stage-laptop CPU `stt-server` backup tested once
- [ ] Rehearsal script; two timed rehearsals on the stage laptop; screen recording saved

### M11. Stretch (only after M10 passes)
- [ ] S2 action-item webhook
- [ ] S3 ask past meetings
- [ ] S4 language selector (multilingual model)

---

## Acceptance criteria (story.md)

| AC | Status | Evidence (test name, measurement, or date of manual check) |
|---|---|---|
| 1 First words < 2 s | ⬜ | |
| 2 Tab audio + unticked error | ⬜ | |
| 3 Mic + tab labels | ⬜ | |
| 4 One-mic speakers + rename | ⬜ | |
| 5 Speaker + timestamp every line | ⬜ | |
| 6 Grey interim replaced in place | ⬜ | |
| 7 Summary / decisions / actions, retry, transcript-only | ⬜ | |
| 8 Stop-to-notes < 10 s | ⬜ | |
| 9 Unguessable, read-only, no login | ⬜ | |
| 10 Survives refresh / crash | ⬜ | |
| 11 Replay through same pipeline | ⬜ | |
| 12 Chrome + Edge on stage laptop | ⬜ | |
| 13 No long-lived secrets in browser | ⬜ | |

Legend: ⬜ not started, 🟡 passes in mock/scripted mode only, ✅ passes with real Whisper and LLM.

---

## Needs keys / needs hardware

| Item | Needs | Script or checklist | Status |
|---|---|---|---|
| Whisper model weights | Internet once (Hugging Face download) | `python -m app.prefetch` | ⬜ |
| GPU host | VM with NVIDIA GPU (T4/L4 or better) from the on-site credits, Docker with GPU support, a hostname for TLS | plan M10.3 | ⬜ |
| Claude notes | `ANTHROPIC_API_KEY` | `npm run smoke:llm` | ⬜ |
| Postgres storage | `DATABASE_URL` in the hosted environment | `/api/health` + one meeting | ⬜ |
| Provided sample meeting audio | File from organisers | drop in `src/public/sample/meeting.wav` | ⬜ |
| Two demo voices | The two presenters, 2 minutes | diarization tuning, plan 5.8 | ⬜ |
| Tab capture with real audio, Edge parity, echo test with speakers (plan A4, A6, A9) | A real Chrome and Edge, a tab playing audio | open `/dev/audio` (`npm run dev`), press Tab / Mic + Tab, tick then untick "Share tab audio" | ⬜ |
| Stage laptop + browser profile | Physical access | Manual checklist below | ⬜ |

## Manual checklist (stage laptop, Chrome then Edge)

- [ ] Open the deployed link, no console errors
- [ ] Connection pill shows "live" (stt-server reachable over `wss://` from the venue network)
- [ ] Mic permission → allow → words appear
- [ ] Mic + Tab: pick the meeting tab, tick "Share tab audio"
- [ ] Untick "Share tab audio" → clear error message
- [ ] Browser "Stop sharing" mid-recording → banner, transcript kept, Stop still makes notes
- [ ] Wifi off for 5 s mid-recording → "Reconnecting" then live again, speakers keep their names
- [ ] Refresh mid-recording → resume dialog → notes from saved transcript
- [ ] Replay sample
- [ ] Notes link opens in a private window on a phone
- [ ] Headphones plugged in for the tab-audio case
- [ ] Each presenter says one full sentence at the start (diarization warm-up)

---

## Measurements

| Date | Mode (model, device) | First-interim lag median / p95 (ms) | Final lag median (ms) | Whisper RTF | Stop-to-notes (s) | Meeting length | Notes |
|---|---|---|---|---|---|---|---|
| | | | | | | | |

## Demo backup

| Item | Value |
|---|---|
| Backup notes link | _not generated yet_ |
| Stage-laptop STT backup | _not tested yet_ |
| Screen recording location | _not recorded yet_ |
| Rehearsal script | _not written yet_ |

---

## Decisions

Record any change to `types/shared.ts` or the WebSocket protocol, any deviation from the plan, and every tuning value.

| Date | Decision | Why |
|---|---|---|
| 2026-12-04 | User-approved Gemini provider: server-only `@google/genai`, `GEMINI_MODEL=gemini-3.1-flash-lite`, JSON Schema plus Zod, 20 s timeout, no SDK retry; mock remains default and Anthropic remains available | User requested a free model for notes, summary, actions and both live/final highlights. Free quotas/data-use terms are documented; no paid or fabricated fallback |
| 2026-12-04 | `POST /api/highlights` accepts 1-100 final lines / 256 KiB; same-origin check, 2 requests/min/IP and 6/min/process. Client checks new speech every 60 s after at least 3 final lines, latest 100 only, 25 s client timeout; Stop aborts/ignores late responses | Bounds free-tier quota use and keeps live generation separate from audio/STT. Live failures are visible and retry on the next interval |
| 2026-12-04 | LLM notes gain optional `highlights: [{label,line}]` (required for Gemini, max 8); server validates references, derives stable `ai-` IDs, maps timestamps and merges manual marks. Summarize API returns/persists `highlights`; shared `Highlight` shape unchanged | Backward-compatible with existing fixtures/providers/stored records; live AI marks persist in IndexedDB and final marks are readable on shared notes |
| 2026-12-04 | v2 plan adopted: single builder, mock-first | Lets the whole app be built and tested before keys and hardware are ready |
| 2026-12-04 | STT = self-hosted Whisper (`faster-whisper`) in our own `stt-server/`, with our own VAD segmentation and ECAPA-based online diarization; browser auth by 60 s HMAC token | Team decision; Whisper has no streaming or diarization of its own |
| 2026-12-04 | Notes LLM default = Claude Opus 5.5, `effort: low` | Speed for the < 10 s Stop-to-notes target; changeable by env |
| 2026-12-04 | `cacheComponents: false` (and no `partialPrefetching`) in `next.config.ts`; route files use `dynamic = "force-dynamic"`, never `runtime` | The scaffold enables Cache Components, which rejects both exports and needs Suspense around every request-time read. `partialPrefetching` throws without it. Plan section 4.3 and AGENT.md updated |
| 2026-12-04 | `@types/node` bumped to `^22` | Scaffold pinned `^20`, which conflicts with vitest 5's peer range; Node here is 22 |
| 2026-12-04 | stt-server test dependency is `httpx2`, not `httpx` | Starlette's TestClient prints a deprecation warning with `httpx` |
| 2026-12-04 | stt-server venv uses Python 3.13 (the only one installed here) | Core deps work on 3.13. Re-check `faster-whisper`/`torch`/`speechbrain` wheel support when `requirements-ml.txt` is installed in M10 (plan says 3.12); the Dockerfiles pin their own Python |
| 2026-12-04 | `reactCompiler: true` kept from the scaffold | Revisit if its lint rules fight the recording-session hook in M7 |
| 2026-12-04 | **No git work at all**: no `git init`, no new git files, no commits; the scaffold's nested `src/.git` is left as it is | User instruction after M0 |
| 2026-12-04 | `types/shared.ts` also exports `ScriptLine` / `ScriptedMeeting` (fixture shape) and `SttStatus` | The scripted meeting is read by three consumers (browser mock, UI fixtures, stt-server). Contracts otherwise exactly as in plan 4.1 |
| 2026-12-04 | Zod mirrors of the contracts live in `types/schemas.ts` (each `satisfies z.ZodType<…>` its interface) | One place for API-body validation (M6) and fixture checks; not in the plan's folder tree |
| 2026-12-04 | Fixture line ids are `fx-NN`; speaker names in the fixture are Asha / Ben; fixture notes use those ids | Notes tests (M6) need stable `lineId`s. The live app still shows "Speaker 1/2" until renamed |
| 2026-12-04 | `STT_TOKEN_SECRET` check is "at least 32 **characters**" on both servers (plan said bytes) | Simple, identical on both sides; generate with `openssl rand -base64 48` |
| 2026-12-04 | `vitest.config.mts` (not `.ts`) | Silences Vite's ESM-config warning in a CommonJS package |
| 2026-12-04 | `startCapture().stop()` is **async** (returns a Promise); the worklet answers a `"flush"` message with its buffered tail, then `"flushed"` | Without a flush, the last ≤200 ms of speech would be lost on Stop. `RecordingSession.stop()` (M7) must `await` it before `provider.finish()`. Plan 5.11 step 2 already orders it that way |
| 2026-12-04 | Capture has injectable deps (`CaptureDeps`, `ReplayDeps`); all Web Audio code is in `lib/audio/webaudio.ts` | Error mapping and flush behaviour are unit tested without a browser; the graph itself is covered by `scripts/probe-audio.mjs` |
| 2026-12-04 | `AudioWorklet` that fails to load maps to `UNSUPPORTED_BROWSER`; a mic track that ends without a `devicechange` maps to `CAPTURE_ENDED`, with one (within 2 s) to `DEVICE_CHANGED` | No dedicated error code exists for a failed worklet; the two cases need different advice to the user |
| 2026-12-04 | Mic-only recording is still gated on Chromium (`checkBrowserSupport`) | Story says Chrome and Edge only; tab capture is the Chromium-only feature but the product promise is one browser family |
| 2026-12-04 | Replay audio is tagged source `"mic"` (so it is diarized like a one-mic meeting) and plays out loud by default (`playOut`) | Matches plan 5.4; the probe page turns playout off |
| 2026-12-04 | `/health` gains `ready` (false while the model loads); the server loads models in the background unless the engine is scripted/fake | A first start downloads and loads for minutes; the process must answer `/health` meanwhile. Sessions get `BUSY` until ready |
| 2026-12-04 | New setting `START_TIMEOUT_SEC` (default 5): no `start` message within it → `AUTH_FAILED` | A silent socket must not hold a slot open |
| 2026-12-04 | `app.main:app` is created lazily (module `__getattr__`); tests use `create_app(settings, engine_factory)` | Importing the module must not need the secret, and uvicorn still resolves `app.main:app` |
| 2026-12-04 | Short blocklisted phrases ("Thank you.") are kept when Whisper is confident it was speech (no_speech ≤ 0.2 and avg_logprob ≥ −0.8) | A genuine short "thank you" must not vanish; the hallucinations it guards against come with doubtful probabilities |
| 2026-12-04 | A segment's reported `startSec` is where the VAD heard speech start (not the 200 ms pre-roll fed to the model); `endSec` is the end of the last speech | Pre-roll is only there so first syllables are not clipped |
| 2026-12-04 | If a segment that already showed an interim is then dropped (blip, hallucination), an empty final with the same `segmentId` is sent | The browser engine (M5) deletes a segment on an empty final, so the grey text disappears |
| 2026-12-04 | After a resume the engine's `segmentId` prefix is `r<seconds mod 1e6>-` (not a running counter) | The resume registry expires entries, so a counter could repeat; a clock-based prefix cannot collide with the earlier connection's ids |
| 2026-12-04 | A dev `STT_TOKEN_SECRET` was generated into `src/.env.local` and `stt-server/.env` (64 chars; never printed or committed) | The scaffold's env files had it empty and the server refuses to start without it. Replace it for any deployed environment |
| 2026-12-04 | `/api/stt-token` allows a request with no `Origin` (curl, server to server) and one whose Origin host equals the `Host`/`X-Forwarded-Host` header or `PUBLIC_BASE_URL`'s host; everything else 403 | Plan says "403 foreign Origin" and the M4 verify step uses curl. The token alone is not a credential for anything but our own STT server, which checks its own Origin list |
| 2026-12-04 | The provider stack is `ResilientProvider(() => RoutedProvider)`: each (re)connect fetches a token; the server's reply (`mock` or `whisper`) picks `MockSttProvider` or `WhisperProvider` | One place decides mock vs real, driven by the server env, so the browser needs no `NEXT_PUBLIC_` switch |
| 2026-12-04 | A dropped connection retracts any open interim with an empty final (same `segmentId`) before reconnecting | The server restarts the open segment under an `r<n>-` id after a resume, so the old grey text would otherwise stay forever. The M5 engine must delete a line on an empty final |
| 2026-12-04 | After a resume, results are shifted by the start (in stream seconds) of the first re-sent chunk, which can be up to one chunk (200 ms) before the last final's end | Chunk-granular resend; the shift is exact for the stream timeline, only the overlap is approximate |
| 2026-12-04 | Resilient buffer: 10 s while connected, 30 s while reconnecting | Plan says 10 s; a long outage would otherwise lose the start of the gap |
| 2026-12-04 | Mock STT time multiplier: `?mockFast=1` gives 10x (read in `provider.ts`; `mockSpeed` option overrides) | Plan 5.7; used by e2e only |
| 2026-12-04 | Engine API beyond the plan: `onFinal`, `onRemoved`, `onSpeakers` (sync events for persistence), `getFinalLines()`, `getSpeakers()` (only keys that have lines), `load(lines, speakers)` for resume, `setStreamStart(source, perfMs)` | The recorder (M7) and persistence need them; `change` stays the throttled UI event |
| 2026-12-04 | A line's `lagMs` is the first interim's lag until its final arrives, then the final's lag | One field on `TranscriptLine`; the tracker keeps both series (`stats("firstInterim" \| "final")`, default first interim, the number the story judges) |
| 2026-12-04 | Lag is clamped to ≥ 0 | The mock at `?mockFast=1` emits results ahead of real time |
| 2026-12-04 | With two sources a stray diarization speaker id is ignored: the speaker key is always the source | Plan 5.9; diarization is only requested for a single source |
| 2026-12-04 | `load()` keeps every saved name as an override for its key and renumbers "Speaker N" from the keys it sees | Names the user chose must survive a resume; default numbering for new speakers continues after them |
| 2026-12-04 | Persistence statuses: `recording` and `stopped` both count as unfinished (offered by the resume dialog); only `submitted` does not | A Stop whose upload failed (`SAVE_FAILED`) must still be recoverable |
| 2026-12-04 | Anthropic server-side refusal fallback (beta) **skipped** | Plan says only if the installed SDK accepts it on the parse path; not verified here. A refusal or any API error is one failed attempt: retry once, then transcript-only |
| 2026-12-04 | `AnthropicNotesLlm` loads the SDK with a dynamic import and passes `apiKey` explicitly; errors surface as `Notes request failed (HTTP <status>)` | Mock deployments never load the SDK; error text can never carry the key or transcript |
| 2026-12-04 | `POST /api/meetings` requires every transcript line to be final (`isFinal: true`), at most 5,000 lines, 2 MB (checked by header and by real size), title ≤ 200, durationMs ≤ 24 h | Plan 4.3 "finals only"; the extra caps keep a public unauthenticated endpoint bounded. No rate limit on it (plan has none) |
| 2026-12-04 | `summarize` is retried for a `transcript_only` meeting (only `ready` is final) | A user may retry after a transient LLM outage; an empty transcript just returns the no-speech message again |
| 2026-12-04 | Concurrent summarize calls for one id share one in-process run (`inflight` map) | Double-click or a retry racing the first call must not pay for the LLM twice. Across several server instances this is best effort |
| 2026-12-04 | Mock LLM is deliberately loose (`Agreed.` counts as a decision, so the fixture yields 5 decisions and 10 action items) | Plan 5.12 regexes; it exists for plumbing and tests, not for quality |
| 2026-12-04 | `FileMeetingStore.get` validates the stored JSON with `MeetingRecordSchema`; a corrupt file throws (route returns 500) rather than being served | Better a visible failure than a half-broken notes page |

| 2026-12-04 | M7 auto-start: mic and replay start when the page opens (after the saved-session check); anything with a tab shows a Record button | `getDisplayMedia` needs a click on the page, and a click on the landing page does not carry over a navigation |
| 2026-12-04 | M7 resume: "Generate notes" must not auto-start a new recording; "Discard" does | Found in the browser check: resuming also started a fresh replay (fixed with a ref guard in `RecordView`) |
| 2026-12-04 | M7 recorder owns all orchestration (injectable deps, plain class + `useSyncExternalStore`); the stream clock starts after capture resolves; Stop order is capture.stop → provider.finish → close → finalize → persist "stopped" → POST → summarize | Testable without a browser (27 tests); no audio lost on Stop |
| 2026-12-04 | M7 landing forwards `mockFast` and `debug` query params to `/record`; base font 18 px, dark-mode media query removed | Test and demo switches; high contrast for a projector |

| 2026-12-04 | M8 action items render as cards (task, owner, due, time link), not a `<table>` | Plan said table; cards stay readable at 375 px without horizontal scroll |
| 2026-12-04 | M8 a note whose `lineId` is not in the transcript renders its time as plain text; a highlight links to the last line starting at or before its timestamp | No dead links; highlights have no line id of their own |
| 2026-12-04 | `npm run typecheck` is now `next typegen && tsc --noEmit`; `speakerColor` moved to `lib/speaker-color.ts` | `PageProps<"/n/[id]">` types only exist after typegen, so a fresh checkout would fail; the server page cannot import from a client component |
| 2026-12-04 | M9 `run-stt-fake.mjs` runs the scripted server with `DIARIZE_BACKEND=fake` and takes the secret from the environment, else `src/.env.local` | `off` disables speaker ids in the scripted engine; the e2e stack and local `stt:fake` share one script |
| 2026-12-04 | M9 e2e: three servers (app :3000 mock, app :3001 whisper, stt-server :8766) via Playwright `webServer`; the whisper spec runs in real time (~17 s) | The scripted server follows the audio clock; the mock path uses `?mockFast=1` (10x) |
| 2026-12-04 | M9 `smoke:llm` runs under `tsx --conditions=react-server` | `server-only` throws outside Next unless that condition is set |
| 2026-12-04 | M10 ECAPA loads with `local_strategy=COPY` | SpeechBrain symlinks the Hugging Face cache by default; Windows without the symlink privilege fails with WinError 1314 |
| 2026-12-04 | M10 browser-support decision moved out of render (`hooks/useBrowserSupport.ts`, `useSyncExternalStore` with a "supported" server snapshot) | Found by the real-Whisper browser probe: React error #418 (hydration mismatch) on `/` and `/record`, because the server has no `navigator`. The demo-path e2e now fails on any page error or React console error (not run against the old code, only against the fix) |
| 2026-12-04 | M10 the user's test video (18.6 s of speech) is now `public/sample/meeting.wav`; the old placeholder tone is kept as `meeting-placeholder.wav` (`npm run sample` regenerates it) | The user asked to see the video run in the UI; Replay now plays real speech |
| 2026-12-04 | M10 GPU on Windows: `app/cuda.py` adds `site-packages/nvidia/*/bin` to the DLL search path before faster-whisper loads; `nvidia-cublas-cu12` and `nvidia-cudnn-cu12` listed in `requirements-ml.txt` for Windows only | CTranslate2 loads `cublas64_12.dll` / `cudnn64_9.dll` by name; pip puts them where Windows does not look. Linux GPU hosts get them from the CUDA base image |
| 2026-12-04 | M10 diarizer embeds at most the middle 4 s of a segment (`MAX_EMBED_SEC`) | Profiling the GPU run: finals lagged ~7 s because ECAPA on this CPU takes 5.7 s for a 12 s segment and blocks the model lock; 4 s takes 0.3 s. Finals now lag ~2.4 s. Cost: similarity between same-voice segments drops a little (one voice: 0.58 full vs 0.41 cropped), so the threshold matters more |
| 2026-12-04 | M10 demo run uses `SPK_THRESHOLD=0.35` (env only, code default stays 0.45) | On the one-voice test video the speaker model gave 0.41-0.65 between segments, so 0.45 split one voice into two. 0.35 is untuned for two different voices: tune with the two demo voices (M10.5) |
| 2026-12-04 | M10 Stop waits up to 10 s for the server's `finished` (was 3 s in `WhisperProvider`, 4 s in the recorder) | Found in the UI run: on a CPU slower than real time the server still has queued audio at Stop, answers `finish` only after decoding it, and the 3 s limit cut off the last phrase. A fast server answers at once, so the longer limit costs nothing there. Verified by a frame timeline (`finished` now arrives with the last final) |
| 2026-12-04 | UI refresh: the landing page includes an audio chooser, illustrative product previews and clearly labelled illustrative testimonials; meeting-app names describe browser-tab capture, not integrations | The existing product has no accounts, official integrations or live AI insights; the design must not imply otherwise |
| 2026-12-04 | Shared-note action items now use a horizontally scrollable table on small screens | The UI brief requests a structured table; timestamp anchors and server-rendered, JavaScript-free reading remain intact |

## Issues / bugs

| # | Found in | Description | Status |
|---|---|---|---|
| 1 | M0 | `create-next-app` ran `git init` inside `src/` (one scaffold commit). Deleting it was refused by the command guard | Closed: user chose no git work; left untouched |

## Log

| Date | Milestone | What was done | Verify result |
|---|---|---|---|
| 2026-12-04 | Gemini intelligence | Optional Gemini notes provider, structured summaries/decisions/actions/final highlights, bounded live highlight endpoint and polling, transcript highlight styling, IndexedDB/manual-marker preservation, provider-aware smoke script and setup docs | lint, typecheck, 315 vitest tests, build, 14 isolated production e2e tests and 83 Python tests passed; client bundles exclude server key variables/SDK. Real Gemini not called: no key supplied |
| 2026-12-04 | UI follow-up | Phosphor icon font, reference-inspired footer and hydration-safe browser capability checks | lint, typecheck, 290 vitest tests, build and 13 e2e tests passed; supported and unsupported browsers checked on production pages |
| 2026-12-04 | M10 (CPU part) | `requirements-ml.txt` installed, weights prefetched, real Whisper server run on CPU, `scripts/probe-whisper.mjs`, `hooks/useBrowserSupport.ts`, ECAPA load fix | smoke_stream and browser probe pass (see M10 checkboxes); e2e 8/8, lint + typecheck clean, pytest 83 |
| 2026-12-04 | UI refresh | Editorial landing, recording workspace and shared notes presentation; retained the existing recording and notes pipeline | lint, typecheck, 290 vitest tests, 10 e2e tests, build and 83 Python tests passed; ready notes tested without JavaScript at 375 px |
| 2026-12-04 | M9 | `playwright.config.ts` (3 servers), `tests/e2e/` (helpers + 5 specs, 8 tests), `scripts/run-stt-fake.mjs`, `scripts/smoke-llm.mjs`, both READMEs | lint, typecheck, vitest 290, e2e 8/8, build OK, pytest 83; no secret in `.next/static` |
| 2026-12-04 | M8 | `app/n/[id]/page.tsx`, `not-found.tsx`, `components/notes/CopyLinkButton.tsx`, `lib/notes/view.ts`, `lib/speaker-color.ts`, `scripts/make-backup-notes.mjs` | vitest 290 passed (5 new), lint + typecheck + build clean; curl + Browser pane checks on desktop and 375 px |
| 2026-12-04 | M7 | `lib/session/recorder.ts`, `hooks/useRecordingSession.ts`, components (SpeakerName, TranscriptLineRow, TranscriptView, StatusBanner, ErrorBanner, LagBadge, NotesLinkCard, HighlightButton, ResumeDialog, RecordControls), `app/page.tsx`, `app/HomeChooser.tsx`, `app/record/` | vitest 285 passed (27 new), lint + typecheck clean, build OK, manual run in Browser pane with mock STT: record, rename, highlight, stop, link, resume |
| 2026-12-04 | Planning | `implementation-planv2.md`, `progress.md`, `AGENT.md` written | n/a |
| 2026-12-04 | Planning | Plan, progress and AGENT.md switched to self-hosted Whisper; milestones renumbered (new M3 stt-server, M4 browser STT client) | n/a |
| 2026-12-04 | M6 | `lib/notes/` (schema, prompt, llm, mock, anthropic, summarize, factory), `lib/storage/` (ids, store, file, pg), `app/api/meetings/route.ts`, `app/api/meetings/[id]/summarize/route.ts` | vitest 258 passed (68 new), lint + typecheck clean, build OK, curl round trip with the fixture OK |
| 2026-12-04 | M5 | `lib/transcript/`: `engine`, `speakers`, `lag`, `persist` (+ `attachPersistence`) | vitest 190 passed (39 new), lint + typecheck clean |
| 2026-12-04 | M4 | `lib/stt/`: `token`, `rate-limit`, `token-route`, `whisper-protocol`, `whisper`, `mock`, `resilient`, `token-client`, `provider`; `app/api/stt-token/route.ts` | vitest 151 passed, lint + typecheck clean, build OK, curl + static-bundle scan OK, Node-signed token accepted by the live Python server |
| 2026-12-04 | M3 | stt-server: `auth`, `session` (handshake, limits, resume), `main` (`create_app`, `/health`, `/ws`), `vad`, `transcriber`, `filters`, `diarizer`, engines (`scripted`, `whisper_engine`, `factory`), `prefetch`, `scripts/smoke_stream.py`, both Dockerfiles, `Caddyfile.example`, README | pytest 83 passed; scripted server + smoke script over a real WebSocket: 9 finals, RTF 0.13 at 8x |
| 2026-12-04 | M2 | Resample, PCM16, chunking, capture worklet, `capture.ts` (mic + tab, errors, flush), `replay.ts`, browser support check, `/dev/audio` probe + `scripts/probe-audio.mjs` | vitest 74 passed, lint + typecheck clean, probe 13/13 in headless Chromium, prod build OK (`/dev/audio` 404) |
| 2026-12-04 | M1 | Contracts + zod mirrors, `AppError`/messages, env parser, 46-line fixture meeting with notes, fixture stream helpers, placeholder WAV; stt-server `protocol.py`, `config.py`, `script.py` | vitest 21 passed, pytest 23 passed, lint + typecheck clean |
| 2026-12-04 | M0 | Scaffolded `src/` (Next 16.5, React 19.3, Tailwind 4.3) and `stt-server/` (FastAPI, venv); configs, env examples, health endpoints, first pytest | lint, typecheck, vitest (no tests), build: pass. pytest: 1 passed. Both `/health` endpoints answered over HTTP |
