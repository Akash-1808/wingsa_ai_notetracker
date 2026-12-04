# stt-server

Self-hosted streaming speech-to-text for the meeting notes app. The browser streams 16 kHz mono PCM over a WebSocket;
this server answers with interim (grey) and final (black) transcript segments, with speaker ids when it is asked to
tell speakers apart. Whisper cannot stream by itself, so a VAD cuts the audio into segments and the segment is
re-decoded as it grows (see `app/engines/whisper_engine.py`).

Protocol: `docs/implementation-planv2.md` section 4.2. Browser side: `src/lib/stt/whisper*.ts` (M4).

## Quick start (no model, no GPU)

```powershell
python -m venv .venv
./.venv/Scripts/python.exe -m pip install -r requirements.txt pytest httpx2
./.venv/Scripts/python.exe -m pytest                       # unit + WebSocket tests
$env:ENGINE = "scripted"                                  # replays the demo meeting against the audio clock
./.venv/Scripts/python.exe -m uvicorn app.main:app --port 8765
```

`STT_TOKEN_SECRET` (32+ characters) must be set, in the environment or in `.env`, and must equal the one in
`src/.env.local`. The server refuses to start without it. Copy `.env.example` to `.env`.

## Real Whisper

```powershell
./.venv/Scripts/python.exe -m pip install -r requirements-ml.txt
$env:WHISPER_MODEL = "small.en"; $env:WHISPER_DEVICE = "cpu"   # CPU dev; use large-v3-turbo on a GPU
./.venv/Scripts/python.exe -m app.prefetch                     # download weights once
./.venv/Scripts/python.exe -m uvicorn app.main:app --port 8765
./.venv/Scripts/python.exe scripts/smoke_stream.py ../src/public/sample/meeting.wav --diarize
```

`/health` returns `ready: false` while the model loads (first start can take minutes), then `ready: true`.

### NVIDIA GPU

`requirements-ml.txt` also installs the CUDA 12 cuBLAS and cuDNN 9 libraries on Windows, and `app/cuda.py` puts them on
the DLL path, so nothing else needs installing besides an NVIDIA driver (CUDA 12 capable, 525 or newer):

```powershell
$env:WHISPER_MODEL = "large-v3-turbo"; $env:WHISPER_DEVICE = "cuda"; $env:WHISPER_COMPUTE_TYPE = "float16"
./.venv/Scripts/python.exe -m uvicorn app.main:app --port 8765
```

`/health` should report `"device": "cuda"`. `large-v3-turbo` in float16 fits a 6 GB card (checked on an RTX 3050 laptop
GPU); use `small.en` for a smaller download. The speaker model (ECAPA) still runs on the CPU and only looks at the
middle 4 s of each segment, which keeps segment closing fast.

## Commands

| | |
|---|---|
| `./.venv/Scripts/python.exe -m pytest` | All tests: auth, filters, diarizer, engines, WebSocket protocol, health. No model or GPU |
| `./.venv/Scripts/python.exe -m uvicorn app.main:app --port 8765` | Run the server (`ENGINE=scripted` for the model-free demo meeting) |
| `./.venv/Scripts/python.exe -m app.prefetch` | Download the Whisper, Silero and ECAPA weights once |
| `./.venv/Scripts/python.exe scripts/smoke_stream.py <wav> [--diarize]` | Stream a WAV through a running server and print lines, real-time factor and latency |
| `npm run stt:fake` (in `../src`) | Start the scripted server on :8766 with the app's token secret (used by the Playwright whisper spec) |

On Linux or macOS use `./.venv/bin/python` instead of `./.venv/Scripts/python.exe`.

## Endpoints

| | |
|---|---|
| `GET /health` | `{ok, ready, engine, model, device, diarize, sessions}`. Names and counts only. |
| `WS /ws` | First message `start` (with a 60 s HMAC token), then binary audio. Close codes: 1000 done, 4400 bad message, 4401 auth failed, 4503 busy, 1011 internal. |

## Settings

All in `.env.example`. The ones worth knowing: `ENGINE` (`whisper` or `scripted`), `WHISPER_MODEL`, `WHISPER_DEVICE`,
`DIARIZE_BACKEND` (`ecapa`, `fake`, `off`), `SPK_THRESHOLD`, `INTERIM_EVERY_MS`, `MAX_SESSIONS`, `ALLOWED_ORIGINS`.

## Deploy

`Dockerfile` (CPU) and `Dockerfile.gpu` (CUDA 12 + cuDNN 9) bake the weights in at build time. `Caddyfile.example`
puts TLS in front so pages served over https can use `wss://`. The GPU image has not been built or run yet; that
happens in M10.

## Layout

```
app/main.py          FastAPI app, /health, /ws
app/session.py       one connection: handshake, auth, queue, resume
app/auth.py          token + origin checks
app/protocol.py      message models
app/vad.py           Silero VAD (energy VAD for tests)
app/transcriber.py   faster-whisper (fake for tests)
app/diarizer.py      ECAPA embeddings + online clustering
app/filters.py       hallucination filter
app/engines/         whisper_engine, scripted, factory
tests/               no model or GPU needed
```
