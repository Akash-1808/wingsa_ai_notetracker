"""Stream an audio file to a running STT server in real time and print what comes back, with timings.

    python scripts/smoke_stream.py ../src/public/sample/meeting.wav [--url ws://localhost:8765/ws] [--diarize]

Signs its own token with STT_TOKEN_SECRET (environment or stt-server/.env). Lag = how long after the audio had been
sent a result arrived. RTF = total wall time / audio length (below 1 is faster than real time).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
import wave
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.auth import sign_token  # noqa: E402
from app.config import _load_dotenv  # noqa: E402

import os  # noqa: E402

SR = 16000
CHUNK_SEC = 0.2


def read_wav(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as w:
        rate, width, channels = w.getframerate(), w.getsampwidth(), w.getnchannels()
        if width != 2:
            sys.exit("only 16-bit PCM wav files are supported")
        data = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
    if channels > 1:
        data = data.reshape(-1, channels).mean(axis=1)
    if rate != SR:
        n = int(len(data) * SR / rate)
        data = np.interp(np.linspace(0, len(data) - 1, n), np.arange(len(data)), data).astype(np.float32)
    return data


async def run(args: argparse.Namespace) -> int:
    import websockets  # installed with uvicorn[standard]

    _load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    secret = os.environ.get("STT_TOKEN_SECRET", "")
    if len(secret) < 32:
        sys.exit("STT_TOKEN_SECRET is not set (environment or stt-server/.env)")

    audio = read_wav(Path(args.file))
    seconds = len(audio) / SR
    sid = f"smoke-{int(time.time())}"
    token = sign_token(secret, sid, args.source, int(time.time()) + 60)
    lags: list[float] = []
    finals = 0

    async with websockets.connect(args.url, origin=args.origin, max_size=None) as ws:
        await ws.send(
            json.dumps(
                {
                    "type": "start",
                    "token": token,
                    "sessionId": sid,
                    "source": args.source,
                    "language": args.language,
                    "diarize": args.diarize,
                }
            )
        )
        ready = json.loads(await ws.recv())
        if ready.get("type") != "ready":
            sys.exit(f"server refused: {ready}")
        print(f"ready: model={ready['model']} diarize={ready['diarize']}  audio={seconds:.1f}s")

        t0 = time.perf_counter()
        sent_sec = 0.0

        async def sender() -> None:
            nonlocal sent_sec
            step = int(CHUNK_SEC * SR)
            for i in range(0, len(audio), step):
                chunk = audio[i : i + step]
                await ws.send((np.clip(chunk, -1, 1) * 32767).astype("<i2").tobytes())
                sent_sec = (i + len(chunk)) / SR
                due = t0 + sent_sec / args.speed
                await asyncio.sleep(max(0.0, due - time.perf_counter()))
            await ws.send(json.dumps({"type": "finish"}))

        send_task = asyncio.create_task(sender())
        nonlocal_finals = 0
        async for raw in ws:
            msg = json.loads(raw)
            now = time.perf_counter() - t0
            if msg["type"] == "result":
                lag = max(0.0, now - msg["endSec"] / args.speed)
                lags.append(lag)
                if msg["isFinal"]:
                    nonlocal_finals += 1
                tag = "FINAL " if msg["isFinal"] else "interim"
                spk = f" spk{msg['speaker']}" if msg.get("speaker") is not None else ""
                print(f"[{now:6.2f}s] {tag}{spk} {msg['segmentId']} ({msg['startSec']:.1f}-{msg['endSec']:.1f}) lag {lag:.2f}s: {msg['text']}")
            elif msg["type"] == "error":
                print("error:", msg)
            elif msg["type"] == "finished":
                break
        await send_task
        finals = nonlocal_finals
        wall = time.perf_counter() - t0

    if lags:
        srt = sorted(lags)
        p50, p95 = srt[len(srt) // 2], srt[min(len(srt) - 1, int(len(srt) * 0.95))]
        print(f"\n{finals} finals, {len(lags)} results; lag p50 {p50:.2f}s p95 {p95:.2f}s max {srt[-1]:.2f}s")
    print(f"wall {wall:.1f}s for {seconds:.1f}s audio (RTF {wall / seconds:.2f} at speed x{args.speed:g})")
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("file", help="16-bit PCM wav (any rate, mono or stereo)")
    p.add_argument("--url", default="ws://localhost:8765/ws")
    p.add_argument("--origin", default="http://localhost:3000")
    p.add_argument("--source", choices=["mic", "tab"], default="mic")
    p.add_argument("--language", default=None)
    p.add_argument("--diarize", action="store_true")
    p.add_argument("--speed", type=float, default=1.0, help="1 = real time; 4 = four times faster than real time")
    return asyncio.run(run(p.parse_args()))


if __name__ == "__main__":
    sys.exit(main())
