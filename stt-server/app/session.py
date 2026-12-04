"""One WebSocket connection = one audio stream (plan sections 4.2 and 5.4).

Flow:  accept -> first text frame must be `start` (within START_TIMEOUT_SEC) -> verify Origin + token -> `ready`
       -> binary PCM16 frames in, `result` messages out -> `finish` -> flush -> `finished` -> close(1000).

A reader task drains the socket into a queue while the processor runs the (slow) engine, so the socket is never
starved. The processor tells the engine how much audio is waiting (`backlog_sec`) and the engine skips interims when
behind. If the connection drops, the engine's state (speaker clusters, script position) is parked for RESUME_TTL_SEC so
a reconnect with `resume: true` continues with the same speaker ids.
"""
from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from typing import Callable, Optional

import numpy as np
from pydantic import ValidationError
from starlette.websockets import WebSocket, WebSocketDisconnect

from .auth import AuthError, origin_allowed, verify_token
from .config import Settings
from .engines.base import SegmentEngine
from .protocol import (
    CLOSE_FOR_ERROR,
    CLOSE_NORMAL,
    SAMPLE_RATE,
    ErrorMessage,
    FinishedMessage,
    FinishMessage,
    PingMessage,
    PongMessage,
    ReadyMessage,
    ServerMessage,
    StartMessage,
    dump,
    parse_client_message,
)

log = logging.getLogger("stt.session")

MAX_FRAME_BYTES = 1 << 20  # a 200 ms frame is 6.4 kB; anything near 1 MiB is not our client
BYTES_PER_SEC = SAMPLE_RATE * 2


@dataclass
class _Parked:
    state: Optional[dict]
    expires_at: float


class _Sender:
    """Sends server messages; once the socket is gone it quietly drops them."""

    def __init__(self, ws: WebSocket) -> None:
        self._ws = ws
        self.alive = True

    async def send(self, msg: ServerMessage) -> bool:
        if not self.alive:
            return False
        try:
            await self._ws.send_text(dump(msg))
            return True
        except Exception:  # socket closed under us
            self.alive = False
            return False

    async def close(self, code: int) -> None:
        self.alive = False
        try:
            await self._ws.close(code=code)
        except Exception:
            pass


class SessionManager:
    def __init__(
        self,
        settings: Settings,
        engine_factory: Callable[[StartMessage], SegmentEngine],
        is_ready: Callable[[], bool] = lambda: True,
        model_name: str = "unknown",
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._s = settings
        self._factory = engine_factory
        self._is_ready = is_ready
        self._model = model_name
        self._clock = clock
        self.active = 0
        self._parked: dict[tuple[str, str], _Parked] = {}

    # ---- resume registry -------------------------------------------------------------------------------------------

    def _purge(self) -> None:
        now = self._clock()
        for key in [k for k, v in self._parked.items() if v.expires_at <= now]:
            del self._parked[key]

    def _park(self, key: tuple[str, str], state: Optional[dict]) -> None:
        if state is None:
            return
        self._purge()
        self._parked[key] = _Parked(state, self._clock() + self._s.resume_ttl_sec)

    def _take(self, key: tuple[str, str]) -> Optional[dict]:
        self._purge()
        entry = self._parked.pop(key, None)
        return entry.state if entry else None

    # ---- connection ------------------------------------------------------------------------------------------------

    async def _fail(self, sender: _Sender, code: str, message: str) -> None:
        await sender.send(ErrorMessage(code=code, message=message))  # type: ignore[arg-type]
        await sender.close(CLOSE_FOR_ERROR[code])

    async def _handshake(self, ws: WebSocket, sender: _Sender) -> Optional[StartMessage]:
        try:
            frame = await asyncio.wait_for(ws.receive(), timeout=self._s.start_timeout_sec)
        except asyncio.TimeoutError:
            await self._fail(sender, "AUTH_FAILED", "No start message received")
            return None
        if frame.get("type") == "websocket.disconnect":
            sender.alive = False
            return None
        text = frame.get("text")
        if text is None:
            await self._fail(sender, "AUTH_FAILED", "The first message must be a start message")
            return None
        try:
            start = parse_client_message(text)
        except ValidationError:
            await self._fail(sender, "BAD_MESSAGE", "Malformed start message")
            return None
        if not isinstance(start, StartMessage):
            await self._fail(sender, "AUTH_FAILED", "The first message must be a start message")
            return None
        if not origin_allowed(ws.headers.get("origin"), self._s.allowed_origins):
            await self._fail(sender, "AUTH_FAILED", "Origin not allowed")
            return None
        try:
            verify_token(self._s.token_secret, start.token, start.sessionId, start.source)
        except AuthError as e:
            await self._fail(sender, "AUTH_FAILED", str(e))
            return None
        return start

    async def handle(self, ws: WebSocket) -> None:
        await ws.accept()
        sender = _Sender(ws)

        start = await self._handshake(ws, sender)
        if start is None:
            return

        if not self._is_ready() or self.active >= self._s.max_sessions:
            await self._fail(sender, "BUSY", "Transcription server is busy, try again shortly")
            return

        self.active += 1
        key = (start.sessionId, start.source)
        finished_cleanly = False
        engine: Optional[SegmentEngine] = None
        try:
            engine = self._factory(start)
            if start.resume:
                state = self._take(key)
                engine.segment_prefix = f"r{int(self._clock()) % 1_000_000}-"
                if state is not None:
                    engine.restore_state(state)
            await sender.send(ReadyMessage(model=self._model, diarize=engine.diarize))
            finished_cleanly = await self._run(ws, sender, engine)
        except Exception:
            log.exception("session %s/%s failed", start.sessionId, start.source)
            await self._fail(sender, "INTERNAL", "Transcription failed")
        finally:
            self.active -= 1
            if engine is not None and not finished_cleanly:
                self._park(key, engine.export_state())

    # ---- streaming -------------------------------------------------------------------------------------------------

    async def _run(self, ws: WebSocket, sender: _Sender, engine: SegmentEngine) -> bool:
        """Returns True when the client finished normally."""
        queue: asyncio.Queue = asyncio.Queue()
        queued_bytes = 0

        async def reader() -> None:
            nonlocal queued_bytes
            while True:
                try:
                    frame = await ws.receive()
                except (WebSocketDisconnect, RuntimeError):
                    await queue.put(("closed",))
                    return
                if frame["type"] == "websocket.disconnect":
                    await queue.put(("closed",))
                    return
                data = frame.get("bytes")
                if data is not None:
                    if len(data) % 2 or len(data) > MAX_FRAME_BYTES:
                        await queue.put(("bad", "Audio frames must be PCM16 mono, even length, under 1 MiB"))
                        return
                    queued_bytes += len(data)
                    pcm = np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768.0
                    await queue.put(("audio", pcm))
                    continue
                text = frame.get("text")
                try:
                    message = parse_client_message(text or "")
                except ValidationError:
                    await queue.put(("bad", "Malformed message"))
                    return
                if isinstance(message, FinishMessage):
                    await queue.put(("finish",))
                    return
                if isinstance(message, PingMessage):
                    await queue.put(("ping",))
                    continue
                await queue.put(("bad", "Unexpected start message"))
                return

        reader_task = asyncio.create_task(reader())
        try:
            while True:
                item = await queue.get()
                kind = item[0]
                if kind == "audio":
                    pcm = item[1]
                    queued_bytes -= len(pcm) * 2
                    backlog = max(queued_bytes, 0) / BYTES_PER_SEC
                    for result in await engine.push(pcm, backlog):
                        await sender.send(result)
                elif kind == "ping":
                    await sender.send(PongMessage())
                elif kind == "finish":
                    for result in await engine.flush():
                        await sender.send(result)
                    await sender.send(FinishedMessage())
                    await sender.close(CLOSE_NORMAL)
                    return True
                elif kind == "bad":
                    await self._fail(sender, "BAD_MESSAGE", item[1])
                    return False
                else:  # closed
                    sender.alive = False
                    return False
        finally:
            reader_task.cancel()
            try:
                await reader_task
            except (asyncio.CancelledError, Exception):
                pass
